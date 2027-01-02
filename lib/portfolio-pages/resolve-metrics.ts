import 'server-only';

import { formatDay, formatMoney } from '@/lib/format';
import { analyzePortfolioRisks, healthLevel } from '@/lib/portfolio';
import { storyData } from '@/lib/story';
import type { HistoryPoint, Portfolio } from '@/lib/types';
import { computeStablecoinSharePct, summarizeHistoryPoints } from './aggregate';
import {
  ASSET_CATEGORY_LABELS,
  filterPortfolioByScope,
  hasPortfolioScopeFilter,
} from './classify';
import type { AssetCategory, ScopedKpiMetric } from './constants';
import type { ResolvedWatchlistRule } from './resolved-types';
import type { KpiMetricItem, KpiMetricObject, WatchlistOp, WatchlistRule } from './spec';

export interface EvaluatedScopedMetric {
  metric: ScopedKpiMetric;
  label: string;
  numericValue: number | null;
  formatted: string;
  sublabel?: string;
  tone?: 'default' | 'positive' | 'negative' | 'low' | 'critical';
  scopeSummary?: string;
}

export function formatScopeSummary(scope: {
  chain?: string;
  protocols?: readonly string[];
  category?: AssetCategory;
}): string | undefined {
  const parts: string[] = [];
  if (scope.protocols && scope.protocols.length > 0) parts.push(scope.protocols.join(' · '));
  if (scope.category) parts.push(ASSET_CATEGORY_LABELS[scope.category]);
  if (scope.chain) parts.push(scope.chain.toUpperCase());
  return parts.length > 0 ? parts.join(' · ') : undefined;
}

export function evaluateScopedMetric(
  item: KpiMetricObject,
  basePortfolio: Portfolio,
  historyPoints: readonly HistoryPoint[],
  now: number,
): EvaluatedScopedMetric {
  const scoped = hasPortfolioScopeFilter(item)
    ? filterPortfolioByScope(basePortfolio, item)
    : basePortfolio;
  const scopeSummary = formatScopeSummary(item);
  const risks = analyzePortfolioRisks(scoped);

  let defaultLabel: string;
  let numericValue: number | null = null;
  let formatted = '—';
  let sublabel: string | undefined;
  let tone: EvaluatedScopedMetric['tone'];

  switch (item.metric) {
    case 'filtered_value':
      defaultLabel = scopeSummary ? `${scopeSummary} Value` : 'Filtered Value';
      numericValue = scoped.total;
      formatted = formatMoney(scoped.total);
      if (basePortfolio.total > 0 && hasPortfolioScopeFilter(item)) {
        sublabel = `${((scoped.total / basePortfolio.total) * 100).toFixed(1)}% of total`;
      }
      break;
    case 'filtered_share': {
      defaultLabel = scopeSummary ? `${scopeSummary} Share` : 'Filtered Share';
      const pct = basePortfolio.total > 0 ? (scoped.total / basePortfolio.total) * 100 : 0;
      numericValue = pct;
      formatted = `${pct.toFixed(1)}%`;
      if (hasPortfolioScopeFilter(item)) {
        sublabel = formatMoney(scoped.total);
      }
      break;
    }
    case 'total_net_worth':
      defaultLabel = 'Net Worth';
      numericValue = scoped.total;
      formatted = formatMoney(scoped.total);
      break;
    case 'total_debt':
      defaultLabel = 'Total Debt';
      numericValue = scoped.debt;
      formatted = formatMoney(scoped.debt);
      if (scoped.debt > 0 && scoped.total > 0) {
        sublabel = `${((scoped.debt / scoped.total) * 100).toFixed(1)}% of net worth`;
      }
      break;
    case 'chain_count':
      defaultLabel = 'Active Chains';
      numericValue = scoped.chains.length;
      formatted = String(scoped.chains.length);
      break;
    case 'token_count':
      defaultLabel = 'Tokens';
      numericValue = scoped.tokens.length;
      formatted = String(scoped.tokens.length);
      break;
    case 'position_count':
      defaultLabel = 'DeFi Positions';
      numericValue = scoped.positions.length;
      formatted = String(scoped.positions.length);
      break;
    case 'top_holding_share':
      defaultLabel = 'Top Holding';
      numericValue = risks.largestHolding ? risks.largestHolding.share : null;
      formatted = risks.largestHolding ? `${risks.largestHolding.share.toFixed(1)}%` : '—';
      if (risks.largestHolding) sublabel = risks.largestHolding.name;
      break;
    case 'top_chain_share':
      defaultLabel = 'Top Chain';
      numericValue = risks.largestChain ? risks.largestChain.share : null;
      formatted = risks.largestChain ? `${risks.largestChain.share.toFixed(1)}%` : '—';
      if (risks.largestChain) sublabel = risks.largestChain.name;
      break;
    case 'stablecoin_share': {
      defaultLabel = 'Stablecoin Share';
      const pct = computeStablecoinSharePct(scoped);
      numericValue = pct;
      formatted = `${pct.toFixed(1)}%`;
      break;
    }
    case 'lowest_health_factor': {
      defaultLabel = 'Lowest Health';
      const lowest = risks.lowestHealthPosition;
      if (!lowest || lowest.health === null) {
        numericValue = null;
        formatted = 'None';
        sublabel = 'No borrowed health factor';
      } else {
        numericValue = lowest.health;
        formatted = lowest.health.toFixed(2);
        sublabel = lowest.protocol;
        tone = healthLevel(lowest.health) ?? 'default';
      }
      break;
    }
    case 'seven_day_change_pct': {
      defaultLabel = '7d Change';
      const summary = summarizeHistoryPoints(historyPoints);
      if (!summary || summary.deltaPct === null) {
        numericValue = null;
        formatted = '—';
      } else {
        numericValue = summary.deltaPct;
        const sign = summary.deltaPct > 0 ? '+' : '';
        formatted = `${sign}${summary.deltaPct.toFixed(1)}%`;
        sublabel = `${summary.deltaUsd >= 0 ? '+' : ''}${formatMoney(summary.deltaUsd)}`;
        tone = summary.deltaPct > 0 ? 'positive' : summary.deltaPct < 0 ? 'negative' : 'default';
      }
      break;
    }
    case 'wallet_age': {
      defaultLabel = 'On-Chain Age';
      const story = storyData(scoped);
      numericValue = story ? Math.max(0, (now - story.since) / (365.25 * 86_400_000)) : null;
      formatted = story?.age ?? '—';
      if (story) sublabel = `Since ${formatDay(story.since)}`;
      break;
    }
  }

  return {
    metric: item.metric,
    label: item.label?.trim() || defaultLabel,
    numericValue,
    formatted,
    ...(sublabel ? { sublabel } : scopeSummary && !item.label ? { sublabel: scopeSummary } : {}),
    ...(tone ? { tone } : {}),
    ...(scopeSummary ? { scopeSummary } : {}),
  };
}

export function normalizeKpiItem(item: KpiMetricItem): KpiMetricObject {
  return typeof item === 'string' ? { metric: item } : item;
}

function compareRuleOp(actual: number, op: WatchlistOp, target: number): boolean {
  switch (op) {
    case '>=':
      return actual >= target;
    case '<=':
      return actual <= target;
    case '>':
      return actual > target;
    case '<':
      return actual < target;
  }
}

function formatRuleOp(op: WatchlistOp): string {
  if (op === '>=') return '≥';
  if (op === '<=') return '≤';
  return op;
}

export function formatWatchlistTarget(
  metric: ScopedKpiMetric,
  op: WatchlistOp,
  target: number,
): string {
  const sym = formatRuleOp(op);
  switch (metric) {
    case 'top_holding_share':
    case 'top_chain_share':
    case 'stablecoin_share':
    case 'filtered_share':
    case 'seven_day_change_pct':
      return `${sym} ${Number(target.toFixed(1))}%`;
    case 'total_net_worth':
    case 'total_debt':
    case 'filtered_value':
      return `${sym} ${formatMoney(target)}`;
    case 'lowest_health_factor':
      return `${sym} ${target.toFixed(2)}`;
    case 'wallet_age':
      return `${sym} ${Number(target.toFixed(1))}y`;
    case 'chain_count':
    case 'token_count':
    case 'position_count':
      return `${sym} ${Math.round(target)}`;
  }
}

export function resolveWatchlistRule(
  rule: WatchlistRule,
  getScopedPortfolio: (walletId: string) => Portfolio,
  getScopedHistory: (walletId: string) => HistoryPoint[],
  now: number,
): ResolvedWatchlistRule {
  const walletScope = rule.walletId ?? 'all';
  const basePortfolio = getScopedPortfolio(walletScope);
  const history = rule.metric === 'seven_day_change_pct' ? getScopedHistory(walletScope) : [];
  const evaluated = evaluateScopedMetric(
    {
      metric: rule.metric,
      label: rule.label,
      walletId: walletScope,
      chain: rule.chain,
      protocols: rule.protocols,
      category: rule.category,
    },
    basePortfolio,
    history,
    now,
  );

  let status: ResolvedWatchlistRule['status'] = 'na';
  if (evaluated.numericValue !== null && Number.isFinite(evaluated.numericValue)) {
    status = compareRuleOp(evaluated.numericValue, rule.op, rule.target) ? 'pass' : rule.severity;
  }

  return {
    id: rule.id,
    label: rule.label,
    metric: rule.metric,
    op: rule.op,
    target: rule.target,
    severity: rule.severity,
    status,
    actualValue:
      evaluated.numericValue !== null ? Number(evaluated.numericValue.toFixed(4)) : null,
    actualDisplay: evaluated.numericValue === null ? '—' : evaluated.formatted,
    targetDisplay: formatWatchlistTarget(rule.metric, rule.op, rule.target),
    ...(evaluated.scopeSummary ? { scopeSummary: evaluated.scopeSummary } : {}),
  };
}
