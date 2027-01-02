import 'server-only';

import { z } from 'zod';
import { defineServerTool } from '@/lib/agent-core';
import { usedChains } from '@/lib/fetch-portfolio';
import { getHistory } from '@/lib/history';
import { resolveWalletRoute } from '@/lib/wallet-route';
import type { PortfolioPageContext } from '../../context';
import { WalletParamSchema } from './shared';

const inputSchema = z.object({
  wallet: WalletParamSchema,
});

export const valueHistoryTool = defineServerTool<
  z.infer<typeof inputSchema>,
  unknown,
  PortfolioPageContext
>({
  name: 'get_value_history',
  description:
    'Reads the fixed 7-day 4-hour portfolio valuation series to compute start/end change, high/low, and max drawdown (older 30d/90d windows are not available).',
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

    const chains = await usedChains(route.address);
    if (!chains.length) {
      return { llmView: { address: route.address, pointsCount: 0, note: 'No active chains found.' } };
    }

    const points = await getHistory(route.address, chains);
    const valid = points.filter((p): p is { time: string; value: number } => p.value !== null);
    if (!valid.length) {
      return { llmView: { address: route.address, pointsCount: 0, note: 'History points unavailable.' } };
    }

    const first = valid[0];
    const last = valid[valid.length - 1];
    const deltaUsd = last.value - first.value;
    const deltaPct = first.value > 0 ? (deltaUsd / first.value) * 100 : null;

    let high = valid[0];
    let low = valid[0];
    let peak = valid[0];
    let maxDrawdownPct = 0;
    let maxDrawdownAt: string | null = null;

    for (const pt of valid) {
      if (pt.value > high.value) high = pt;
      if (pt.value < low.value) low = pt;
      if (pt.value > peak.value) peak = pt;
      if (peak.value > 0) {
        const dd = ((peak.value - pt.value) / peak.value) * 100;
        if (dd > maxDrawdownPct) {
          maxDrawdownPct = dd;
          maxDrawdownAt = pt.time;
        }
      }
    }

    const summary = {
      address: route.address,
      pointsCount: valid.length,
      startTime: first.time,
      endTime: last.time,
      startUsd: Number(first.value.toFixed(2)),
      endUsd: Number(last.value.toFixed(2)),
      deltaUsd: Number(deltaUsd.toFixed(2)),
      deltaPct: deltaPct !== null ? Number(deltaPct.toFixed(2)) : null,
      high: { time: high.time, valueUsd: Number(high.value.toFixed(2)) },
      low: { time: low.time, valueUsd: Number(low.value.toFixed(2)) },
      maxDrawdownPct: Number(maxDrawdownPct.toFixed(2)),
      maxDrawdownAt,
    };

    return {
      llmView: summary,
      uiCard: {
        type: 'value-trend',
        title: 'Portfolio Value',
        payload: {
          ...summary,
          points: valid.map((p) => ({ time: p.time, value: p.value })),
        },
      },
    };
  },
});
