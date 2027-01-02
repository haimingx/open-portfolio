import 'server-only';

import { z } from 'zod';
import { defineServerTool } from '@/lib/agent-core';
import {
  getOnchainTokenDetail,
  getOnchainTokenPrices,
  getRecentTokenTransfers,
  type TokenTransferRecord,
} from '@/lib/chaintable';
import { logoUrl, NATIVE_ID } from '@/lib/constants';
import { getCoverage } from '@/lib/coverage';
import { getPortfolio, usedChains } from '@/lib/fetch-portfolio';
import { smallAmountParts } from '@/lib/format';
import { getChains } from '@/lib/reference';
import { isRawContractSymbol } from '@/lib/portfolio-pages/wallet-identity';
import type { Portfolio } from '@/lib/types';
import { resolveWalletRoute } from '@/lib/wallet-route';
import type { PortfolioPageContext } from '../../context';
import { ChainParamSchema, WalletParamSchema, sanitizeSymbol, sanitizeUntrustedLabel } from './shared';

const ADDRESS_RE = /^0x[a-fA-F0-9]{40}$/;
const RAW_INTEGER_RE = /^\d{10,}$/;
const MIN_MEANINGFUL_USD = 0.01;

const inputSchema = z.object({
  wallet: WalletParamSchema,
  chain: ChainParamSchema.describe(
    'Optional chain id such as eth, base, arb. Omit to auto-query the wallet’s top 2–3 active chains.',
  ),
  limit: z.number().int().min(1).max(15).default(10),
  includeUnverified: z
    .boolean()
    .optional()
    .default(false)
    .describe(
      'Set true only when the user asks to inspect unverified zero-price airdrops, spam tokens, or sub-cent dust transfers. Defaults to false.',
    ),
});

export function formatHumanAmount(value: number): string {
  if (!Number.isFinite(value) || value === 0) return '0';
  const tiny = smallAmountParts(value);
  if (tiny) return tiny.full;
  const abs = Math.abs(value);
  const sign = value < 0 ? '-' : '';
  if (abs >= 1_000) {
    return value.toLocaleString('en-US', { maximumFractionDigits: 2 });
  }
  if (abs >= 1) {
    return value.toLocaleString('en-US', { maximumFractionDigits: 4 });
  }
  return `${sign}${abs.toFixed(6).replace(/\.?0+$/, '')}`;
}

function normalizeTxHash(txHash: string): string {
  const trimmed = txHash.trim();
  if (!trimmed) return '';
  if (/^[a-fA-F0-9]{64}$/.test(trimmed)) return `0x${trimmed}`;
  return trimmed;
}

function shortHash(txHash: string): string {
  const normalized = normalizeTxHash(txHash);
  if (!normalized) return '';
  if (normalized.length > 14) return `${normalized.slice(0, 8)}…${normalized.slice(-4)}`;
  return normalized;
}

export interface EnrichedTransfer extends TokenTransferRecord {
  chain: string;
  logoUrl?: string | null;
  isUnverifiedToken?: boolean;
  shortTxHash: string;
  numericAmount?: number | null;
  valueUsd: number | null;
  unpriced?: boolean;
}

export interface FetchEnrichedTransfersResult {
  chains: string[];
  chainLabel: string;
  chainLogos: Record<string, string | null>;
  transfers: EnrichedTransfer[];
  filteredNoiseCount: number;
  allFilteredAsNoise: boolean;
  errors: string[];
}

export async function fetchEnrichedTransfersForWallet(params: {
  address: string;
  portfolio?: Portfolio | null;
  chain?: string;
  limit?: number;
  includeUnverified?: boolean;
  preferredChains?: readonly string[];
}): Promise<FetchEnrichedTransfersResult> {
  const limit = Math.min(15, Math.max(1, params.limit ?? 10));
  const includeUnverified = Boolean(params.includeUnverified);
  const [chainsMeta, portfolio, coverage] = await Promise.all([
    getChains().catch(() => []),
    params.portfolio !== undefined
      ? Promise.resolve(params.portfolio)
      : getPortfolio(params.address).catch(() => null),
    getCoverage().catch(() => null),
  ]);
  const allowedChains = chainsMeta.length ? new Set(chainsMeta.map((c) => c.id)) : undefined;

  // Resolve target chain(s): explicit chain, or auto top 2–3 active chains.
  let targetChains: string[] = [];
  if (params.chain) {
    targetChains = [params.chain.trim().toLowerCase()];
  } else if (params.preferredChains?.length) {
    targetChains = params.preferredChains.slice(0, 3).map((c) => c.toLowerCase());
  } else if (portfolio && portfolio.chains.length > 0) {
    targetChains = portfolio.chains.slice(0, 3).map((c) => c.id.toLowerCase());
  } else {
    const active = await usedChains(params.address).catch(() => []);
    targetChains = active.slice(0, 3).map((c) => c.id.toLowerCase());
  }

  const chainLogos: Record<string, string | null> = {};
  for (const ch of chainsMeta) {
    chainLogos[ch.id.toLowerCase()] = logoUrl(ch.logo_url);
  }
  if (portfolio) {
    for (const ch of portfolio.chains) {
      const id = ch.id.toLowerCase();
      if (!chainLogos[id] && ch.logoUrl) chainLogos[id] = ch.logoUrl;
    }
  }

  if (targetChains.length === 0) {
    return {
      chains: [],
      chainLabel: '',
      chainLogos,
      transfers: [],
      filteredNoiseCount: 0,
      allFilteredAsNoise: false,
      errors: [],
    };
  }

  const perChainLimit = Math.min(60, Math.max(limit * 4, 24));
  const results = await Promise.all(
    targetChains.map((ch) =>
      getRecentTokenTransfers({
        chain: ch,
        address: params.address,
        limit: perChainLimit,
        allowedChains,
      }),
    ),
  );

  const errors = results
    .filter((r) => Boolean(r.error))
    .map((r) => `${r.chain}: ${r.error}`);

  const rawTransfers: Array<TokenTransferRecord & { chain: string; tx_id?: string }> = [];
  for (const r of results) {
    for (const tx of r.transfers) {
      rawTransfers.push({ ...tx, chain: r.chain });
    }
  }
  const tsMs = (iso: string) => {
    const ms = Date.parse(iso);
    return Number.isFinite(ms) ? ms : 0;
  };
  rawTransfers.sort((a, b) => tsMs(b.timestamp) - tsMs(a.timestamp));

  const chainLabel = targetChains.length === 1 ? targetChains[0] : targetChains.join(', ');

  if (rawTransfers.length === 0) {
    return {
      chains: targetChains,
      chainLabel,
      chainLogos,
      transfers: [],
      filteredNoiseCount: 0,
      allFilteredAsNoise: false,
      errors,
    };
  }

  // Build lookup maps from cached portfolio & verified coverage catalog first.
  const knownSymbol = new Map<string, string>();
  const knownPrice = new Map<string, number>();
  const knownDecimals = new Map<string, number>();
  const knownLogo = new Map<string, string>();
  const verifiedTokenSet = new Set<string>();

  if (coverage) {
    for (const tok of coverage.tokens) {
      const k = `${tok.chain.toLowerCase()}:${tok.id.toLowerCase()}`;
      verifiedTokenSet.add(k);
      if (tok.symbol && !knownSymbol.has(k)) knownSymbol.set(k, tok.symbol);
      if (tok.logoUrl && !knownLogo.has(k)) knownLogo.set(k, tok.logoUrl);
    }
  }

  if (portfolio) {
    for (const tok of portfolio.tokens) {
      const k = `${tok.chain.toLowerCase()}:${tok.tokenId.toLowerCase()}`;
      if (tok.symbol) knownSymbol.set(k, tok.symbol);
      if (tok.logoUrl && !knownLogo.has(k)) knownLogo.set(k, tok.logoUrl);
      if (typeof tok.price === 'number' && Number.isFinite(tok.price) && tok.price > 0) {
        knownPrice.set(k, tok.price);
      }
    }
  }

  const missingPricesByChain = new Map<string, Set<string>>();
  const needDetailKeys: Array<{ chain: string; tokenId: string; key: string }> = [];
  const seenDetailKeys = new Set<string>();

  for (const tx of rawTransfers) {
    const tokenId = tx.tokenId.toLowerCase();
    if (!ADDRESS_RE.test(tokenId)) continue;
    const k = `${tx.chain}:${tokenId}`;
    if (!knownPrice.has(k)) {
      let set = missingPricesByChain.get(tx.chain);
      if (!set) {
        set = new Set();
        missingPricesByChain.set(tx.chain, set);
      }
      set.add(tokenId);
    }
    const needsDecimals = RAW_INTEGER_RE.test(tx.amount.trim());
    const needsSymbol = isRawContractSymbol(tx.symbol, tokenId) && !knownSymbol.has(k);
    if ((needsDecimals || needsSymbol) && !seenDetailKeys.has(k) && needDetailKeys.length < 8) {
      seenDetailKeys.add(k);
      needDetailKeys.push({ chain: tx.chain, tokenId, key: k });
    }
  }

  await Promise.all([
    ...[...missingPricesByChain.entries()].map(async ([ch, ids]) => {
      const priceMap = await getOnchainTokenPrices(ch, [...ids]).catch(() => new Map());
      for (const [id, entry] of priceMap.entries()) {
        if (
          typeof entry.priceUsd === 'number' &&
          Number.isFinite(entry.priceUsd) &&
          entry.priceUsd > 0
        ) {
          knownPrice.set(`${ch}:${id}`, entry.priceUsd);
        }
      }
    }),
    ...needDetailKeys.map(async ({ chain: ch, tokenId, key }) => {
      const detail = await getOnchainTokenDetail(ch, tokenId).catch(() => null);
      if (!detail) return;
      if (detail.symbol && !isRawContractSymbol(detail.symbol, tokenId)) {
        knownSymbol.set(key, detail.symbol);
      }
      if (typeof detail.decimals === 'number') knownDecimals.set(key, detail.decimals);
      if (detail.priceUsd !== null && detail.priceUsd > 0 && !knownPrice.has(key)) {
        knownPrice.set(key, detail.priceUsd);
      }
      if (detail.logoUrl && !knownLogo.has(key)) {
        knownLogo.set(key, detail.logoUrl);
      }
    }),
  ]);

  const evaluated = rawTransfers.map((tx) => {
    const tokenId = tx.tokenId.toLowerCase();
    const k = `${tx.chain}:${tokenId}`;
    const candidateTxSymbol = isRawContractSymbol(tx.symbol, tokenId) ? null : tx.symbol;
    const candidateKnown = knownSymbol.get(k) ?? null;
    const rawSymbol =
      candidateTxSymbol ??
      (candidateKnown && !isRawContractSymbol(candidateKnown, tokenId) ? candidateKnown : null);
    const symbol = rawSymbol ? sanitizeSymbol(rawSymbol, '') || null : null;
    const isUnverifiedToken = !symbol;
    const rawStr = tx.amount.trim();
    let numericAmount: number | null = null;
    let isUnscaledWei = false;
    if (RAW_INTEGER_RE.test(rawStr)) {
      if (knownDecimals.has(k)) {
        numericAmount = Number(rawStr) / 10 ** knownDecimals.get(k)!;
      } else {
        isUnscaledWei = true;
      }
    } else {
      const parsed = Number(rawStr);
      if (Number.isFinite(parsed)) numericAmount = parsed;
    }

    const displayAmount =
      numericAmount !== null
        ? formatHumanAmount(numericAmount)
        : sanitizeUntrustedLabel(rawStr, 32);

    const price = knownPrice.get(k) ?? null;
    const hasLivePrice = price !== null && Number.isFinite(price) && price > 0;
    const rawValueUsd =
      hasLivePrice && numericAmount !== null && !isUnscaledWei ? numericAmount * price : null;
    const valueUsd = rawValueUsd !== null ? Number(rawValueUsd.toFixed(2)) : null;

    const isNative = tokenId === NATIVE_ID;
    const isVerified = hasLivePrice || isNative || verifiedTokenSet.has(k);
    const isDust =
      (numericAmount !== null && numericAmount <= 0) ||
      (rawValueUsd !== null && rawValueUsd < MIN_MEANINGFUL_USD);
    const isMeaningful = isVerified && !isDust;
    const unpriced = !hasLivePrice;

    const rawTxHash = tx.tx_id || tx.txHash;
    const normalizedHash = normalizeTxHash(rawTxHash);

    const resolvedLogo = knownLogo.get(k) ?? null;

    const record: EnrichedTransfer = {
      timestamp: tx.timestamp,
      direction: tx.direction,
      tokenId: tx.tokenId,
      chain: tx.chain,
      txHash: normalizedHash,
      symbol,
      ...(isUnverifiedToken ? { isUnverifiedToken: true } : {}),
      ...(resolvedLogo ? { logoUrl: resolvedLogo } : {}),
      counterparty: sanitizeUntrustedLabel(tx.counterparty, 48),
      amount: displayAmount,
      ...(numericAmount !== null ? { numericAmount } : {}),
      shortTxHash: shortHash(normalizedHash),
      valueUsd,
      ...(unpriced ? { unpriced: true } : {}),
    };

    return { record, isMeaningful };
  });

  const meaningful = evaluated.filter((item) => item.isMeaningful).map((item) => item.record);
  const filteredNoiseCount = includeUnverified ? 0 : evaluated.length - meaningful.length;
  const allFilteredAsNoise = !includeUnverified && meaningful.length === 0 && evaluated.length > 0;
  const finalTransfers = (
    includeUnverified ? evaluated.map((item) => item.record) : meaningful
  ).slice(0, limit);

  return {
    chains: targetChains,
    chainLabel,
    chainLogos,
    transfers: finalTransfers,
    filteredNoiseCount,
    allFilteredAsNoise,
    errors,
  };
}

export const recentTransfersTool = defineServerTool<
  z.infer<typeof inputSchema>,
  unknown,
  PortfolioPageContext
>({
  name: 'get_recent_transfers',
  description:
    'Reads up to 15 recent token transfers for a wallet on a specific chain or across its top active chains when chain is omitted, enriched with symbols, normalized amounts, USD estimates, and real tx hashes. Filters unverified zero-price spam airdrops and sub-cent dust by default unless includeUnverified is true.',
  inputSchema,
  execute: async (input, ctx) => {
    const target = input.wallet ?? ctx.pageContext?.wallet?.address;
    if (!target) {
      return {
        llmView: {
          error:
            'No wallet specified and no wallet page is open. Ask the user for an EVM address or ENS name.',
        },
      };
    }
    const route = await resolveWalletRoute(target);
    if (!route) {
      return { llmView: { error: `Could not resolve wallet "${target}".` } };
    }

    const isActivePageWallet =
      ctx.pageContext?.wallet?.address?.toLowerCase() === route.address.toLowerCase();
    const preferredChains =
      !input.chain && isActivePageWallet && ctx.pageContext?.availableChains?.length
        ? ctx.pageContext.availableChains.slice(0, 3).map((c) => c.id.toLowerCase())
        : undefined;

    const fetched = await fetchEnrichedTransfersForWallet({
      address: route.address,
      chain: input.chain,
      limit: input.limit,
      includeUnverified: input.includeUnverified,
      preferredChains,
    });

    if (fetched.chains.length === 0) {
      return {
        llmView: {
          address: route.address,
          chains: [],
          count: 0,
          error: 'No active chains found for this wallet.',
        },
      };
    }

    if (fetched.transfers.length === 0 && fetched.errors.length > 0 && !fetched.allFilteredAsNoise) {
      return {
        llmView: {
          chain: fetched.chains.length === 1 ? fetched.chains[0] : fetched.chains.join(','),
          chains: fetched.chains,
          address: route.address,
          count: 0,
          error: fetched.errors.join('; '),
          transfers: [],
        },
      };
    }

    if (fetched.allFilteredAsNoise) {
      return {
        llmView: {
          chain: fetched.chainLabel,
          chains: fetched.chains,
          address: route.address,
          count: 0,
          filteredNoiseCount: fetched.filteredNoiseCount,
          note: 'All recent transfers were unverified zero-price airdrops or sub-cent dust; pass includeUnverified: true to inspect raw transfers.',
          ...(fetched.errors.length > 0 ? { partialErrors: fetched.errors } : {}),
          transfers: [],
        },
      };
    }

    const finalTransfers = fetched.transfers;
    return {
      llmView: {
        chain: fetched.chainLabel,
        chains: fetched.chains,
        address: route.address,
        count: finalTransfers.length,
        ...(fetched.filteredNoiseCount > 0
          ? { filteredNoiseCount: fetched.filteredNoiseCount }
          : {}),
        ...(fetched.errors.length > 0 ? { partialErrors: fetched.errors } : {}),
        transfers: finalTransfers.map((t) => ({
          chain: t.chain,
          timestamp: t.timestamp,
          direction: t.direction,
          symbol: t.symbol ?? t.tokenId,
          amount: t.amount,
          ...(t.valueUsd !== null ? { valueUsd: t.valueUsd } : {}),
          ...(t.unpriced ? { unpriced: true } : {}),
          counterparty: t.counterparty,
          txHash: t.txHash,
          shortTxHash: t.shortTxHash,
        })),
      },
      uiCard: {
        type: 'transfer-list',
        title: 'Recent Transfers',
        payload: {
          chain: fetched.chainLabel,
          chains: fetched.chains,
          chainLogos: fetched.chainLogos,
          address: route.address,
          ...(fetched.filteredNoiseCount > 0
            ? { filteredNoiseCount: fetched.filteredNoiseCount }
            : {}),
          transfers: finalTransfers,
        },
      },
    };
  },
});
