import type { AgentCardPart, AgentToolStatusPart } from '@/lib/agent-core/client';

export type ToolStepStatus = 'running' | 'done' | 'partial' | 'error';

export interface FormattedToolStep {
  id: string;
  kind: 'data' | 'action';
  status: ToolStepStatus;
  runningLabel: string;
  doneLabel: string;
  triggerDoneLabel: string;
  railTitle: string;
  railDetail?: string;
  shortLabel: string;
  durationText?: string;
  errorDetail?: string;
}

export interface ToolRunSummary {
  active: boolean;
  activeLabel: string;
  summaryText: string;
  warningBadge?: string;
  dataCount: number;
  actionCount: number;
  errorCount: number;
  partialCount: number;
}

const CHAIN_DISPLAY_NAMES: Record<string, string> = {
  eth: 'Ethereum',
  arb: 'Arbitrum',
  base: 'Base',
  op: 'Optimism',
  bsc: 'BNB Chain',
  matic: 'Polygon',
  avax: 'Avalanche',
  ftm: 'Fantom',
  xdai: 'Gnosis',
  mnt: 'Mantle',
  linea: 'Linea',
  era: 'zkSync Era',
  scrl: 'Scroll',
  blast: 'Blast',
  zora: 'Zora',
};

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function readInputString(input: unknown, key: string): string | null {
  const rec = asRecord(input);
  if (!rec) return null;
  const val = rec[key];
  return typeof val === 'string' && val.trim() ? val.trim() : null;
}

function readStringArray(input: unknown, key: string): string[] {
  const rec = asRecord(input);
  if (!rec) return [];
  const val = rec[key];
  if (!Array.isArray(val)) return [];
  return val.filter((v): v is string => typeof v === 'string' && v.trim().length > 0);
}

function readOutputNumber(output: unknown, key: string): number | null {
  const rec = asRecord(output);
  if (!rec) return null;
  const val = rec[key];
  return typeof val === 'number' && Number.isFinite(val) ? val : null;
}

function readOutputString(output: unknown, key: string): string | null {
  const rec = asRecord(output);
  if (!rec) return null;
  const val = rec[key];
  return typeof val === 'string' && val.trim() ? val.trim() : null;
}

function formatChainName(raw: string): string {
  const lower = raw.trim().toLowerCase();
  return CHAIN_DISPLAY_NAMES[lower] ?? raw.trim().toUpperCase();
}

export function formatQueryTarget(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.startsWith('0x') && trimmed.length > 14) {
    return `${trimmed.slice(0, 6)}…${trimmed.slice(-4)}`;
  }
  // Preserve lowercase for ENS names (e.g. vitalik.eth) instead of shouting VITALIK.ETH.
  if (trimmed.toLowerCase().endsWith('.eth')) {
    return trimmed.toLowerCase();
  }
  return trimmed.replace(/^\$/, '').toUpperCase();
}

export function formatDurationMs(durationMs?: number): string | undefined {
  if (typeof durationMs !== 'number' || !Number.isFinite(durationMs) || durationMs < 0) {
    return undefined;
  }
  if (durationMs < 1000) {
    return `${Math.max(1, Math.round(durationMs))} ms`;
  }
  return `${(durationMs / 1000).toFixed(1)} s`;
}

function isStreamingArgsState(rawState: unknown): boolean {
  const s = String(rawState ?? '');
  return s === 'input-streaming' || s === 'partial-call';
}

function resolveStatus(params: {
  rawState?: unknown;
  output?: unknown;
  errorText?: string;
  statusMeta?: AgentToolStatusPart;
}): { status: ToolStepStatus; errorDetail?: string } {
  const s = String(params.rawState ?? 'output-available');
  if (s === 'input-streaming' || s === 'input-available' || s === 'call' || s === 'partial-call') {
    return { status: 'running' };
  }

  const outputRec = asRecord(params.output);
  const softError =
    outputRec && typeof outputRec.error === 'string' && outputRec.error.trim()
      ? outputRec.error.trim()
      : undefined;
  const metaError = params.statusMeta?.error?.trim() || undefined;
  const hardErrorText = params.errorText?.trim() || undefined;

  if (
    s === 'output-error' ||
    s === 'error' ||
    s === 'output-denied' ||
    params.statusMeta?.phase === 'error' ||
    Boolean(softError)
  ) {
    return {
      status: 'error',
      errorDetail: hardErrorText ?? metaError ?? softError ?? 'Lookup failed',
    };
  }

  const failedChains = readStringArray(params.output, 'failedChains');
  const firstFailed = readStringArray(asRecord(outputRec?.first), 'failedChains');
  const secondFailed = readStringArray(asRecord(outputRec?.second), 'failedChains');
  const allFailedChains = [...new Set([...failedChains, ...firstFailed, ...secondFailed])];
  const partialErrors = readStringArray(params.output, 'partialErrors');

  if (allFailedChains.length > 0) {
    return {
      status: 'partial',
      errorDetail: `Partial data · skipped ${allFailedChains.slice(0, 3).join(', ')}`,
    };
  }
  if (partialErrors.length > 0) {
    return {
      status: 'partial',
      errorDetail: partialErrors[0],
    };
  }

  return { status: 'done' };
}

export function formatToolStep(part: {
  id: string;
  name: string;
  state?: unknown;
  input?: unknown;
  output?: unknown;
  errorText?: string;
  statusMeta?: AgentToolStatusPart;
}): FormattedToolStep {
  const { status, errorDetail } = resolveStatus({
    rawState: part.state,
    output: part.output,
    errorText: part.errorText,
    statusMeta: part.statusMeta,
  });
  const durationText = formatDurationMs(part.statusMeta?.durationMs);
  const name = part.name;
  const isAction = name.startsWith('ui_');
  // Suppress half-streamed JSON argument fragments during input-streaming so labels never flicker.
  const safeInput = isStreamingArgsState(part.state) ? undefined : part.input;

  if (name === 'get_token_price') {
    const q = readInputString(safeInput, 'query');
    const outSym = readOutputString(part.output, 'symbol');
    const target = outSym ?? (q ? formatQueryTarget(q) : null);
    const source = readOutputString(part.output, 'source');
    const outChainName = readOutputString(part.output, 'chainName');
    const inChain = readInputString(safeInput, 'chain');
    const exchanges = readStringArray(part.output, 'exchanges');
    const includeHistory =
      Boolean(asRecord(part.output)?.history7d) || asRecord(safeInput)?.includeHistory === true;
    const windowSuffix = includeHistory ? '24h & 7d' : '24h';
    const railDetail = outChainName
      ? `${outChainName} · ${windowSuffix}`
      : inChain
        ? `${formatChainName(inChain)} · ${windowSuffix}`
        : source === 'cex' && exchanges.length > 0
          ? `Market spot · ${exchanges.length} ${exchanges.length === 1 ? 'exchange' : 'exchanges'}`
          : `Market spot · ${windowSuffix}`;

    return {
      id: part.id,
      kind: 'data',
      status,
      runningLabel: target ? `Checking ${target} price…` : 'Checking token price…',
      doneLabel: target ? `Token price · ${target}` : 'Token price',
      triggerDoneLabel: target ? `Checked ${target} price` : 'Checked token price',
      railTitle: target ? `${target} spot price` : 'Token spot price',
      railDetail,
      shortLabel: target ? `Token price (${target})` : 'Token price',
      durationText,
      errorDetail,
    };
  }

  if (name === 'inspect_holdings') {
    const sym = readInputString(safeInput, 'symbol');
    const chain = readInputString(safeInput, 'chain');
    const filter = readInputString(safeInput, 'filter');
    const wallet = readInputString(safeInput, 'wallet');
    const kind = readInputString(safeInput, 'kind');
    const outRec = asRecord(part.output);
    const tokCount = Array.isArray(outRec?.tokens) ? outRec.tokens.length : null;
    const posCount = Array.isArray(outRec?.positions) ? outRec.positions.length : null;

    const qualifierParts: string[] = [];
    if (filter === 'unpriced') qualifierParts.push('unpriced');
    else if (filter === 'dust') qualifierParts.push('dust');
    if (sym) qualifierParts.push(formatQueryTarget(sym));
    if (chain) qualifierParts.push(formatChainName(chain));
    if (wallet) qualifierParts.push(formatQueryTarget(wallet));
    const qualifier = qualifierParts.length > 0 ? qualifierParts.join(' · ') : null;

    let railDetail: string | undefined;
    if (tokCount !== null || posCount !== null) {
      const counts: string[] = [];
      if (tokCount !== null && kind !== 'positions') counts.push(`${tokCount} ${tokCount === 1 ? 'token' : 'tokens'}`);
      if (posCount !== null && kind !== 'tokens' && posCount > 0) {
        counts.push(`${posCount} ${posCount === 1 ? 'position' : 'positions'}`);
      }
      railDetail = counts.join(' · ') || 'No matching holdings';
    } else if (qualifier) {
      railDetail = qualifier;
    } else {
      railDetail = 'Balances & DeFi details';
    }

    const shortSubject =
      filter === 'unpriced'
        ? 'unpriced tokens'
        : filter === 'dust'
          ? 'dust tokens'
          : sym
            ? `${formatQueryTarget(sym)} holdings`
            : chain
              ? `${formatChainName(chain)} holdings`
              : 'wallet holdings';

    return {
      id: part.id,
      kind: 'data',
      status,
      runningLabel: `Inspecting ${shortSubject}…`,
      doneLabel: qualifier ? `Holdings · ${qualifier}` : 'Wallet holdings',
      triggerDoneLabel: `Checked ${shortSubject}`,
      railTitle: sym ? `${formatQueryTarget(sym)} holdings` : filter === 'unpriced' ? 'Unpriced tokens' : filter === 'dust' ? 'Dust tokens' : 'Holdings',
      railDetail: chain && sym ? `${formatChainName(chain)} · ${railDetail}` : railDetail,
      shortLabel: sym ? `Holdings (${formatQueryTarget(sym)})` : 'Wallet holdings',
      durationText,
      errorDetail,
    };
  }

  if (name === 'get_wallet_overview') {
    const wallet = readInputString(safeInput, 'wallet');
    const outLabel = readOutputString(part.output, 'label');
    const label = outLabel ?? (wallet ? formatQueryTarget(wallet) : null);
    const chainCount = readOutputNumber(part.output, 'chainCount');
    const tokenCount = readOutputNumber(part.output, 'tokenCount');
    const railDetail =
      chainCount !== null && tokenCount !== null
        ? `${chainCount} ${chainCount === 1 ? 'chain' : 'chains'} · ${tokenCount} ${tokenCount === 1 ? 'token' : 'tokens'}`
        : 'Net worth, chains & age';

    return {
      id: part.id,
      kind: 'data',
      status,
      runningLabel: label ? `Reading ${label} overview…` : 'Reading wallet overview…',
      doneLabel: label ? `Wallet overview · ${label}` : 'Wallet overview',
      triggerDoneLabel: label ? `Checked ${label} overview` : 'Checked wallet overview',
      railTitle: label ? `${label} overview` : 'Wallet overview',
      railDetail,
      shortLabel: 'Wallet overview',
      durationText,
      errorDetail,
    };
  }

  if (name === 'analyze_defi_risks') {
    const wallet = readInputString(safeInput, 'wallet');
    const chain = readInputString(safeInput, 'chain');
    const critical = readOutputNumber(part.output, 'criticalCount');
    const low = readOutputNumber(part.output, 'lowHealthCount');
    const scopeParts = [
      wallet ? formatQueryTarget(wallet) : null,
      chain ? formatChainName(chain) : null,
    ].filter(Boolean);
    const railDetail =
      critical !== null && low !== null
        ? critical > 0 || low > 0
          ? `${critical} critical · ${low} low HF`
          : 'Concentration & debt checked'
        : scopeParts.length > 0
          ? scopeParts.join(' · ')
          : 'Debt, health factors & concentration';

    return {
      id: part.id,
      kind: 'data',
      status,
      runningLabel: chain
        ? `Analyzing ${formatChainName(chain)} DeFi risks…`
        : 'Analyzing DeFi & concentration risks…',
      doneLabel: scopeParts.length > 0 ? `DeFi risks · ${scopeParts.join(' · ')}` : 'DeFi & concentration risks',
      triggerDoneLabel: chain ? `Checked ${formatChainName(chain)} DeFi risks` : 'Checked DeFi & concentration risks',
      railTitle: 'DeFi & concentration risks',
      railDetail,
      shortLabel: 'Risk analysis',
      durationText,
      errorDetail,
    };
  }

  if (name === 'get_value_history') {
    const wallet = readInputString(safeInput, 'wallet');
    const pts = readOutputNumber(part.output, 'pointsCount');
    const railDetail =
      pts !== null
        ? `${pts} points · 4h cadence`
        : wallet
          ? `${formatQueryTarget(wallet)} · 4h cadence`
          : '4h historical valuation';

    return {
      id: part.id,
      kind: 'data',
      status,
      runningLabel: wallet
        ? `Reading ${formatQueryTarget(wallet)} 7-day trend…`
        : 'Reading 7-day value trend…',
      doneLabel: wallet ? `7-day trend · ${formatQueryTarget(wallet)}` : '7-day value trend',
      triggerDoneLabel: 'Checked 7-day value trend',
      railTitle: '7-day value trend',
      railDetail,
      shortLabel: '7-day trend',
      durationText,
      errorDetail,
    };
  }

  if (name === 'compare_wallets') {
    const first = readInputString(safeInput, 'first');
    const second = readInputString(safeInput, 'second');
    const outRec = asRecord(part.output);
    const outFirst = readOutputString(outRec?.first, 'label');
    const outSecond = readOutputString(outRec?.second, 'label');
    const labelA = outFirst ?? (first ? formatQueryTarget(first) : null);
    const labelB = outSecond ?? (second ? formatQueryTarget(second) : null);
    const pair = labelA && labelB ? `${labelA} vs ${labelB}` : labelB ? `vs ${labelB}` : null;
    const sharedChains = readStringArray(part.output, 'sharedChains').length;
    const sharedTokens = Array.isArray(outRec?.sharedTokens) ? outRec.sharedTokens.length : null;
    const railDetail =
      sharedTokens !== null
        ? `${sharedChains} shared chains · ${sharedTokens} shared tokens`
        : 'Side-by-side portfolio & risk diff';

    return {
      id: part.id,
      kind: 'data',
      status,
      runningLabel: pair ? `Comparing ${pair}…` : 'Comparing wallets…',
      doneLabel: pair ? `Wallet comparison · ${pair}` : 'Wallet comparison',
      triggerDoneLabel: pair ? `Compared ${pair}` : 'Compared wallets',
      railTitle: pair ?? 'Wallet comparison',
      railDetail,
      shortLabel: 'Wallet comparison',
      durationText,
      errorDetail,
    };
  }

  if (name === 'check_token_coverage') {
    const q = readInputString(safeInput, 'query');
    const target = q ? formatQueryTarget(q) : null;
    const matched = readOutputNumber(part.output, 'matchedCount');
    const railDetail =
      matched !== null
        ? `${matched} allowlist ${matched === 1 ? 'match' : 'matches'}`
        : 'Allowlist eligibility check';

    return {
      id: part.id,
      kind: 'data',
      status,
      runningLabel: target ? `Checking ${target} coverage…` : 'Checking token coverage…',
      doneLabel: target ? `Token coverage · ${target}` : 'Token coverage',
      triggerDoneLabel: target ? `Checked ${target} coverage` : 'Checked token coverage',
      railTitle: target ? `${target} coverage` : 'Token coverage',
      railDetail,
      shortLabel: target ? `Coverage (${target})` : 'Token coverage',
      durationText,
      errorDetail,
    };
  }

  if (name === 'get_recent_transfers') {
    const chain = readInputString(safeInput, 'chain');
    const outChains = readStringArray(part.output, 'chains');
    const count = readOutputNumber(part.output, 'count');
    const chainDisplay = chain
      ? formatChainName(chain)
      : outChains.length === 1
        ? formatChainName(outChains[0])
        : outChains.length > 1
          ? outChains.map(formatChainName).join(', ')
          : null;
    const railDetail =
      chainDisplay && count !== null
        ? `${chainDisplay} · ${count} ${count === 1 ? 'tx' : 'txs'}`
        : count !== null
          ? `${count} ${count === 1 ? 'tx' : 'txs'}`
          : chainDisplay ?? 'Top active chains';

    return {
      id: part.id,
      kind: 'data',
      status,
      runningLabel: chainDisplay ? `Fetching ${chainDisplay} transfers…` : 'Fetching recent transfers…',
      doneLabel: chainDisplay ? `Recent transfers · ${chainDisplay}` : 'Recent transfers',
      triggerDoneLabel: chainDisplay ? `Checked ${chainDisplay} transfers` : 'Checked recent transfers',
      railTitle: 'Recent transfers',
      railDetail,
      shortLabel: chainDisplay ? `Transfers (${chainDisplay})` : 'Recent transfers',
      durationText,
      errorDetail,
    };
  }

  if (name === 'get_trending_wallets') {
    const count = readOutputNumber(part.output, 'count');
    return {
      id: part.id,
      kind: 'data',
      status,
      runningLabel: 'Fetching trending wallets…',
      doneLabel: 'Trending wallets',
      triggerDoneLabel: 'Checked trending wallets',
      railTitle: 'Trending wallets',
      railDetail: count !== null ? `${count} wallets` : 'Most viewed portfolios',
      shortLabel: 'Trending wallets',
      durationText,
      errorDetail,
    };
  }

  if (name === 'web_search') {
    const rawQuery = readInputString(safeInput, 'query') ?? readOutputString(part.output, 'query');
    const cleanQuery = rawQuery ? rawQuery.replace(/\s+/g, ' ').trim() : null;
    const shortQuery =
      cleanQuery && cleanQuery.length > 32
        ? `${cleanQuery.slice(0, 31).trimEnd()}…`
        : cleanQuery;
    const count = readOutputNumber(part.output, 'count');

    const railDetail =
      count !== null && count > 0 && shortQuery
        ? `${count} ${count === 1 ? 'source' : 'sources'} · ${shortQuery}`
        : shortQuery
          ? shortQuery
          : count !== null && count > 0
            ? `${count} ${count === 1 ? 'source' : 'sources'}`
            : 'Public web context';

    return {
      id: part.id,
      kind: 'data',
      status,
      runningLabel: shortQuery ? `Searching "${shortQuery}"…` : 'Searching the web…',
      doneLabel: shortQuery ? `Web search · ${shortQuery}` : 'Web search',
      triggerDoneLabel:
        shortQuery && shortQuery.length <= 24 ? `Searched "${shortQuery}"` : 'Searched web',
      railTitle: 'Web search',
      railDetail,
      shortLabel: 'Web search',
      durationText,
      errorDetail,
    };
  }

  if (name === 'ui_filter_chain') {
    const chain = readInputString(safeInput, 'chain');
    const ch = chain ? formatChainName(chain) : null;
    return {
      id: part.id,
      kind: 'action',
      status,
      runningLabel: ch ? `Filtering view to ${ch}…` : 'Clearing chain filter…',
      doneLabel: ch ? `Filtered view to ${ch}` : 'Cleared chain filter',
      triggerDoneLabel: ch ? `Filtered view to ${ch}` : 'Cleared chain filter',
      railTitle: ch ? `Filtered chain · ${ch}` : 'Cleared chain filter',
      railDetail: 'Active page view',
      shortLabel: 'Updated view',
      durationText,
      errorDetail,
    };
  }

  if (name === 'ui_switch_mode') {
    const mode = readInputString(safeInput, 'mode');
    return {
      id: part.id,
      kind: 'action',
      status,
      runningLabel: 'Switching view mode…',
      doneLabel: mode ? `Switched to ${mode} view` : 'Switched view mode',
      triggerDoneLabel: mode ? `Switched to ${mode} view` : 'Switched view mode',
      railTitle: 'View mode',
      railDetail: mode ? `Switched to ${mode}` : 'Updated mode',
      shortLabel: 'Updated view',
      durationText,
      errorDetail,
    };
  }

  if (name === 'ui_toggle_sections') {
    const hide = readStringArray(safeInput, 'hide');
    const show = readStringArray(safeInput, 'show');
    const details: string[] = [];
    if (hide.length) details.push(`hid ${hide.join(', ')}`);
    if (show.length) details.push(`showed ${show.join(', ')}`);
    return {
      id: part.id,
      kind: 'action',
      status,
      runningLabel: 'Updating visible sections…',
      doneLabel: 'Updated visible sections',
      triggerDoneLabel: 'Updated visible sections',
      railTitle: 'Visible sections',
      railDetail: details.join(' · ') || 'Section visibility updated',
      shortLabel: 'Updated view',
      durationText,
      errorDetail,
    };
  }

  if (name === 'ui_focus_item') {
    const kind = readInputString(safeInput, 'kind');
    const key = readInputString(safeInput, 'key');
    const chainPrefix = key?.includes(':') ? formatChainName(key.split(':')[0]) : null;
    return {
      id: part.id,
      kind: 'action',
      status,
      runningLabel: kind ? `Highlighting ${kind} on page…` : 'Highlighting item on page…',
      doneLabel: kind ? `Highlighted ${kind}` : 'Highlighted item',
      triggerDoneLabel: kind ? `Highlighted ${kind}` : 'Highlighted item',
      railTitle: kind ? `Focused ${kind}` : 'Focused item',
      railDetail: chainPrefix ? `${chainPrefix} table row` : 'Scrolled & highlighted row',
      shortLabel: 'Updated view',
      durationText,
      errorDetail,
    };
  }

  if (name === 'ui_navigate') {
    const targetObj = asRecord(asRecord(safeInput)?.target);
    const navType = targetObj && typeof targetObj.type === 'string' ? targetObj.type : null;
    let targetLabel: string | null = null;
    if (navType === 'wallet' && typeof targetObj?.wallet === 'string') {
      targetLabel = formatQueryTarget(targetObj.wallet);
    } else if (
      navType === 'compare' &&
      typeof targetObj?.first === 'string' &&
      typeof targetObj?.second === 'string'
    ) {
      targetLabel = `${formatQueryTarget(targetObj.first)} vs ${formatQueryTarget(targetObj.second)}`;
    }
    return {
      id: part.id,
      kind: 'action',
      status,
      runningLabel: targetLabel ? `Opening ${targetLabel}…` : 'Navigating page…',
      doneLabel: targetLabel ? `Opened ${targetLabel}` : 'Navigated page',
      triggerDoneLabel: targetLabel ? `Opened ${targetLabel}` : 'Navigated page',
      railTitle: 'Navigation',
      railDetail: targetLabel ?? 'Updated route',
      shortLabel: 'Updated view',
      durationText,
      errorDetail,
    };
  }

  if (name === 'ui_open_share') {
    const card = readInputString(safeInput, 'card');
    return {
      id: part.id,
      kind: 'action',
      status,
      runningLabel: 'Opening share dialog…',
      doneLabel: 'Opened share dialog',
      triggerDoneLabel: 'Opened share dialog',
      railTitle: 'Share dialog',
      railDetail: card ? `${card} card style` : 'Ready to share',
      shortLabel: 'Updated view',
      durationText,
      errorDetail,
    };
  }

  return {
    id: part.id,
    kind: isAction ? 'action' : 'data',
    status,
    runningLabel: isAction ? 'Updating view…' : 'Querying on-chain data…',
    doneLabel: isAction ? 'Updated view' : 'On-chain lookup',
    triggerDoneLabel: isAction ? 'Updated view' : 'Checked on-chain source',
    railTitle: isAction ? 'View action' : 'On-chain lookup',
    railDetail: isAction ? 'Updated page state' : 'Completed query',
    shortLabel: isAction ? 'Updated view' : 'On-chain lookup',
    durationText,
    errorDetail,
  };
}

export function summarizeToolRun(steps: readonly FormattedToolStep[]): ToolRunSummary {
  const runningSteps = steps.filter((s) => s.status === 'running');
  const completedCount = steps.length - runningSteps.length;
  const dataSteps = steps.filter((s) => s.kind === 'data');
  const actionSteps = steps.filter((s) => s.kind === 'action');
  const errorCount = steps.filter((s) => s.status === 'error').length;
  const partialCount = steps.filter((s) => s.status === 'partial').length;

  if (runningSteps.length > 0) {
    const current = runningSteps[runningSteps.length - 1];
    const activeLabel =
      steps.length > 1
        ? `${Math.min(steps.length, completedCount + 1)}/${steps.length} · ${current.runningLabel}`
        : current.runningLabel;
    return {
      active: true,
      activeLabel,
      summaryText: activeLabel,
      dataCount: dataSteps.length,
      actionCount: actionSteps.length,
      errorCount,
      partialCount,
    };
  }

  let summaryText: string;
  if (dataSteps.length === 1) {
    summaryText = dataSteps[0].triggerDoneLabel;
  } else if (dataSteps.length > 1) {
    summaryText = `Checked ${dataSteps.length} sources`;
  } else {
    summaryText = actionSteps[0]?.triggerDoneLabel ?? 'Updated view';
  }

  if (dataSteps.length > 0 && actionSteps.length > 0) {
    summaryText = `${summaryText} · Updated view`;
  }

  let warningBadge: string | undefined;
  if (errorCount > 0) {
    warningBadge = `${errorCount} ${errorCount === 1 ? 'warning' : 'warnings'}`;
  } else if (partialCount > 0) {
    warningBadge = `${partialCount} partial`;
  }

  return {
    active: false,
    activeLabel: '',
    summaryText,
    warningBadge,
    dataCount: dataSteps.length,
    actionCount: actionSteps.length,
    errorCount,
    partialCount,
  };
}

function holdingsCardFingerprint(payload: unknown): string | null {
  const rec = asRecord(payload);
  if (!rec) return null;
  const extractKeys = (list: unknown): string[] => {
    if (!Array.isArray(list)) return [];
    const keys: string[] = [];
    for (const item of list) {
      const itemRec = asRecord(item);
      if (itemRec && typeof itemRec.key === 'string' && itemRec.key.trim()) {
        keys.push(itemRec.key.trim());
      }
    }
    return keys;
  };
  const keys = [
    ...extractKeys(rec.tokens),
    ...extractKeys(rec.positions),
    ...extractKeys(rec.items),
  ];
  return keys.length > 0 ? keys.join('|') : null;
}

// Deduplicate repeated cards in one assistant turn:
// 1. For holdings-list cards with identical ordered item keys (e.g. "all" and "dust" returning the exact same rows), keep only the first card.
// 2. Otherwise keep the latest emission for identical (cardType, title) pairs.
export function dedupeCards<T extends AgentCardPart>(cards: readonly T[]): T[] {
  const seenByTitle = new Map<string, number>();
  const seenHoldingsFingerprints = new Set<string>();
  const out: T[] = [];
  for (const card of cards) {
    if (card.cardType === 'holdings-list') {
      const fp = holdingsCardFingerprint(card.payload);
      if (fp) {
        if (seenHoldingsFingerprints.has(fp)) {
          continue;
        }
        seenHoldingsFingerprints.add(fp);
      }
    }
    const key = `${card.cardType}::${card.title ?? ''}`;
    const existingIdx = seenByTitle.get(key);
    if (existingIdx !== undefined) {
      out[existingIdx] = card;
    } else {
      seenByTitle.set(key, out.length);
      out.push(card);
    }
  }
  return out;
}
