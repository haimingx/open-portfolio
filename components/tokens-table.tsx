'use client';

import { Fragment, useEffect, useRef, useState } from 'react';
import { formatAmount, formatShare, shortAddress } from '@/lib/format';
import { groupTokens, previewList, type TokenGroup } from '@/lib/portfolio';
import { useToggleSet } from '@/lib/use-toggle-set';
import { useOptionalPageController } from './agent/page-controller';
import { Amount } from './amount';
import { Caret } from './caret';
import { Money } from './money';
import { Price, Unpriced } from './price';
import type { TokenHolding } from '@/lib/types';
import { SOURCE_ROWS } from '@/lib/data-sources';
import { DataSource } from './data-source';
import { ChainLogo, TokenLogo } from './logo';
import { Rail } from './rail';

function AskLineIcon() {
  return (
    <svg width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
      <path d="M8 2.25 9.5 6.5 13.75 8 9.5 9.5 8 13.75 6.5 9.5 2.25 8 6.5 6.5Z" strokeLinejoin="round" />
    </svg>
  );
}

function HoldingRows({
  group,
  chainName,
  chainLogo,
  onAsk,
}: {
  group: TokenGroup;
  chainName: (id: string) => string;
  chainLogo: (id: string) => string | null;
  onAsk?: () => void;
}) {
  const onChain = (chain: string) => group.holdings.filter((h) => h.chain === chain).length;
  return (
    <div className="ledger">
      <div className="ledger-group">
        {group.holdings.map((h) => (
          <div className="ledger-row" key={`${h.chain}:${h.tokenId}`}>
            {/* Two contracts of one asset on a chain (native and bridged USDC) are told apart by address */}
            <span className="asset"><ChainLogo src={chainLogo(h.chain)} name={chainName(h.chain)} chainId={h.chain} size={24} className="logo" /><span>{chainName(h.chain)}{onChain(h.chain) > 1 ? ` · ${shortAddress(h.tokenId)}` : ''}</span></span>
            <span className="quiet"><Amount value={h.amount} /></span>
            <span className="quiet col-price"><Price value={h.price} /></span>
            <span className="strong"><Money value={h.value} /></span>
          </div>
        ))}
      </div>
      {onAsk && (
        <div className="agent-detail-ask">
          <button type="button" onClick={onAsk}>
            <AskLineIcon />
            <span>Ask AI about this holding →</span>
          </button>
        </div>
      )}
    </div>
  );
}

export function TokensTable({ tokens, total, chainName, chainLogo, curl, sourceChain, scope, merge, focusedKey }: {
  tokens: TokenHolding[]; total: number; chainName: (id: string) => string; chainLogo: (id: string) => string | null; curl: string; sourceChain: string | null; scope: string[] | null; merge: boolean;
  focusedKey?: { key: string; nonce: number } | null;
}) {
  const controller = useOptionalPageController();
  const [all, setAll] = useState(false);
  const [open, toggle] = useToggleSet();
  const [highlightKey, setHighlightKey] = useState<string | null>(null);
  const sectionRef = useRef<HTMLElement>(null);

  const groups = groupTokens(tokens, merge);
  const focusedMatch = focusedKey
    ? groups.find(
        (g) =>
          g.key === focusedKey.key ||
          g.holdings.some((h) => `${h.chain}:${h.tokenId}` === focusedKey.key),
      )
    : undefined;
  const effectiveShowAll = all || Boolean(focusedMatch);
  const { visible, expandable } = previewList(groups, effectiveShowAll);

  useEffect(() => {
    if (!focusedKey || !focusedMatch) return;
    const row = sectionRef.current?.querySelector<HTMLElement>(
      `tr[data-item-key="${CSS.escape(focusedMatch.key)}"]`,
    );
    row?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    const start = setTimeout(() => setHighlightKey(focusedMatch.key), 0);
    const clear = setTimeout(() => setHighlightKey(null), 2200);
    return () => {
      clearTimeout(start);
      clearTimeout(clear);
    };
  }, [focusedKey, focusedMatch]);

  return (
    <section ref={sectionRef} className="block" aria-label="Tokens">
      <Rail title="Tokens" value={tokens.reduce((s, t) => s + t.value, 0)} total={total} />
      <div>
        <table className="wallet-table">
          <colgroup><col /><col className="c-detail" /><col className="c-price" /><col className="c-value" /><col className="c-share" /></colgroup>
          <thead><tr><th scope="col">Token</th><th scope="col" className="col-detail">Amount</th><th scope="col" className="col-price">Price</th><th scope="col" className="col-value">Value</th><th scope="col" className="col-share">Share</th></tr></thead>
          <tbody>
            {visible.map((g) => {
              const merged = g.holdings.length > 1;
              const expanded = open.has(g.key) || focusedMatch?.key === g.key;
              const logo = <span className="logos"><TokenLogo src={g.logoUrl} symbol={g.symbol} size={24} className="logo" /></span>;
              const chainsLabel = [...new Set(g.holdings.map((h) => chainName(h.chain)))].join(', ');
              const triggerAsk = controller?.agentEnabled
                ? () =>
                    controller.openAgent(
                      merged
                        ? `Analyze ${g.symbol} holdings on this wallet across ${chainsLabel}: valuation, concentration, and any risks.`
                        : `Analyze ${g.symbol} (${chainsLabel}) on this wallet: valuation, concentration, and any risks.`,
                      {
                        focusedEntity: {
                          kind: 'token',
                          key: g.key,
                          label: g.symbol,
                          chain: merged ? undefined : g.holdings[0]?.chain,
                        },
                      },
                    )
                : undefined;
              const askBtn = triggerAsk ? (
                <button
                  type="button"
                  className="agent-row-ask"
                  aria-label={`Ask AI about ${g.symbol}`}
                  title={`Ask AI about ${g.symbol}`}
                  onClick={triggerAsk}
                >
                  <AskLineIcon />
                  <span>Ask</span>
                </button>
              ) : null;

              return (
                <Fragment key={g.key}>
                  <tr
                    data-item-key={g.key}
                    className={highlightKey === g.key ? 'agent-focused-row' : undefined}
                  >
                    <td>
                      <span className="asset">
                        {logo}
                        <span className="text">
                          <span className="title agent-title-inline">
                            {merged ? (
                              <button
                                type="button"
                                className="position token-group agent-title-toggle"
                                aria-expanded={expanded}
                                onClick={() => toggle(g.key)}
                              >
                                <span className="strong">{g.symbol}</span>
                                <Caret />
                              </button>
                            ) : (
                              <span className="strong">{g.symbol}</span>
                            )}
                            {askBtn}
                          </span>
                          <span className="sub">
                            {merged
                              ? `${new Set(g.holdings.map((h) => h.chain)).size} chains`
                              : chainName(g.holdings[0].chain)}
                          </span>
                        </span>
                      </span>
                    </td>
                    <td className="col-detail">{formatAmount(g.amount)}</td>
                    {/* Amount × price = value, so an odd price stands out here */}
                    <td className="col-price"><Price value={g.price} /></td>
                    <td className="strong col-value">{g.price === null ? <Unpriced /> : <Money value={g.value} />}</td>
                    <td className="quiet col-share">{g.price === null ? <Unpriced /> : formatShare(g.value, total)}</td>
                  </tr>
                  {merged && expanded && (
                    <tr className={highlightKey === g.key ? 'position-detail agent-focused-row' : 'position-detail'}>
                      <td colSpan={5}>
                        <HoldingRows group={g} chainName={chainName} chainLogo={chainLogo} onAsk={triggerAsk} />
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
        </table>
        {(expandable || groups.length === 0) && (
          <div className="more">
            {expandable && <button className="text-btn" onClick={() => setAll(!effectiveShowAll)}>{effectiveShowAll ? 'Show fewer' : `Show all ${groups.length} tokens`}</button>}
            {groups.length === 0 && <span className="sub" style={{ padding: '11px 0' }}>No tokens on these chains.</span>}
          </div>
        )}
        <DataSource rows={SOURCE_ROWS.tokens(sourceChain ?? '{chain}')} chain={sourceChain} scope={scope} curl={curl} />
      </div>
    </section>
  );
}
