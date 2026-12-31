import { describe, expect, it } from 'vitest';
import {
  dedupeCards,
  formatDurationMs,
  formatQueryTarget,
  formatToolStep,
  summarizeToolRun,
} from './tool-labels';

describe('agent tool labels and card deduplication', () => {
  it('maps server and client tools to human-readable labels with zero raw tool names or SDK states', () => {
    const runningPrice = formatToolStep({
      id: '1',
      name: 'get_token_price',
      state: 'input-available',
      input: { query: 'eth' },
    });
    expect(runningPrice.kind).toBe('data');
    expect(runningPrice.status).toBe('running');
    expect(runningPrice.runningLabel).toBe('Checking ETH price…');
    expect(runningPrice.triggerDoneLabel).toBe('Checked ETH price');
    expect(runningPrice.railTitle).toBe('ETH spot price');
    expect(runningPrice.railDetail).toBe('Market spot · 24h');
    expect(runningPrice.railDetail).not.toMatch(/on-chain/i);
    expect(runningPrice.railTitle).not.toBe(runningPrice.triggerDoneLabel);

    const ethHistoryPrice = formatToolStep({
      id: '1b',
      name: 'get_token_price',
      state: 'output-available',
      input: { query: 'ETH', includeHistory: true },
      output: { symbol: 'ETH', source: 'market', chainName: 'Ethereum', history7d: { highUsd: 1700, lowUsd: 1500 } },
    });
    expect(ethHistoryPrice.railDetail).toBe('Ethereum · 24h & 7d');
    expect(ethHistoryPrice.railDetail).not.toMatch(/on-chain/i);

    const btcSpotPrice = formatToolStep({
      id: '1c',
      name: 'get_token_price',
      state: 'output-available',
      input: { query: 'BTC' },
      output: { symbol: 'BTC', source: 'cex', exchanges: ['coinbase', 'okx', 'bybit'] },
    });
    expect(btcSpotPrice.railDetail).toBe('Market spot · 3 exchanges');
    expect(btcSpotPrice.railDetail).not.toMatch(/on-chain/i);

    const doneAction = formatToolStep({
      id: '2',
      name: 'ui_filter_chain',
      state: 'output-available',
      input: { chain: 'base' },
    });
    expect(doneAction.kind).toBe('action');
    expect(doneAction.status).toBe('done');
    expect(doneAction.doneLabel).toBe('Filtered view to Base');

    for (const step of [runningPrice, doneAction]) {
      for (const text of [
        step.runningLabel,
        step.doneLabel,
        step.triggerDoneLabel,
        step.railTitle,
        step.railDetail ?? '',
      ]) {
        expect(text).not.toMatch(/get_|ui_|output-available|input-streaming|input-available/);
      }
    }
  });

  it('suppresses half-streamed args during input-streaming and preserves lowercase .eth ENS names', () => {
    const streamingPartial = formatToolStep({
      id: '1',
      name: 'get_token_price',
      state: 'input-streaming',
      input: { query: 'E' },
    });
    expect(streamingPartial.status).toBe('running');
    expect(streamingPartial.runningLabel).toBe('Checking token price…');

    expect(formatQueryTarget('vitalik.eth')).toBe('vitalik.eth');
    expect(formatQueryTarget('Vitalik.ETH')).toBe('vitalik.eth');
    expect(formatQueryTarget('0xd8da6bf26964af9d7eed9e03e53415d37aa96045')).toBe('0xd8da…6045');

    const overview = formatToolStep({
      id: '2',
      name: 'get_wallet_overview',
      state: 'output-available',
      input: { wallet: 'vitalik.eth' },
      output: { label: 'vitalik.eth', chainCount: 6, tokenCount: 22 },
      statusMeta: { toolCallId: '2', toolName: 'get_wallet_overview', phase: 'completed', durationMs: 340 },
    });
    expect(overview.triggerDoneLabel).toBe('Checked vitalik.eth overview');
    expect(overview.railDetail).toBe('6 chains · 22 tokens');
    expect(overview.durationText).toBe('340 ms');
    expect(formatDurationMs(1420)).toBe('1.4 s');
  });

  it('flags soft llmView.error outputs and failedChains honestly instead of showing completed', () => {
    const softErr = formatToolStep({
      id: 'e1',
      name: 'get_recent_transfers',
      state: 'output-available',
      input: { chain: 'arb' },
      output: { error: 'RPC timeout on Arbitrum' },
      statusMeta: { toolCallId: 'e1', toolName: 'get_recent_transfers', phase: 'error', durationMs: 1200, error: 'RPC timeout on Arbitrum' },
    });
    expect(softErr.status).toBe('error');
    expect(softErr.errorDetail).toBe('RPC timeout on Arbitrum');
    expect(softErr.durationText).toBe('1.2 s');

    const partial = formatToolStep({
      id: 'p1',
      name: 'analyze_defi_risks',
      state: 'output-available',
      output: { criticalCount: 0, lowHealthCount: 0, failedChains: ['Linea'] },
    });
    expect(partial.status).toBe('partial');
    expect(partial.errorDetail).toContain('Linea');

    const runSummary = summarizeToolRun([softErr, partial]);
    expect(runSummary.active).toBe(false);
    expect(runSummary.summaryText).toBe('Checked 2 sources');
    expect(runSummary.warningBadge).toBe('1 warning');
  });

  it('shows multi-tool progress counters while running and quiet non-redundant summary when done', () => {
    const multiInFlight = summarizeToolRun([
      formatToolStep({ id: '1', name: 'analyze_defi_risks', state: 'output-available', output: { criticalCount: 1, lowHealthCount: 0 } }),
      formatToolStep({ id: '2', name: 'get_recent_transfers', state: 'input-available', input: { chain: 'eth' } }),
      formatToolStep({ id: '3', name: 'get_token_price', state: 'input-available', input: { query: 'ETH' } }),
    ]);
    expect(multiInFlight.active).toBe(true);
    expect(multiInFlight.activeLabel).toBe('2/3 · Checking ETH price…');

    const dataPlusAction = summarizeToolRun([
      formatToolStep({ id: '1', name: 'get_token_price', state: 'output-available', input: { query: 'ETH' } }),
      formatToolStep({ id: '2', name: 'ui_filter_chain', state: 'output-available', input: { chain: 'eth' } }),
    ]);
    expect(dataPlusAction.active).toBe(false);
    expect(dataPlusAction.dataCount).toBe(1);
    expect(dataPlusAction.actionCount).toBe(1);
    expect(dataPlusAction.summaryText).toBe('Checked ETH price · Updated view');

    const actionOnly = summarizeToolRun([
      formatToolStep({ id: '1', name: 'ui_switch_mode', state: 'output-available', input: { mode: 'story' } }),
    ]);
    expect(actionOnly.dataCount).toBe(0);
    expect(actionOnly.summaryText).toBe('Switched to story view');
  });

  it('deduplicates repeated cards of the same (cardType, title) keeping the latest emission', () => {
    const deduped = dedupeCards([
      { cardId: 'c1', cardType: 'token-price', title: 'ETH Price', payload: { priceUsd: 1600 } },
      { cardId: 'c2', cardType: 'risk-alert', title: 'Risk', payload: {} },
      { cardId: 'c3', cardType: 'token-price', title: 'ETH Price', payload: { priceUsd: 1628.98 } },
    ]);
    expect(deduped).toHaveLength(2);
    expect(deduped[0].cardId).toBe('c3');
    expect(deduped[1].cardId).toBe('c2');
  });

  it('deduplicates holdings-list cards with identical ordered item keys keeping only the first card', () => {
    const sameItems = {
      tokens: [
        { key: 'eth:0xa', symbol: 'ETH', valueUsd: 8 },
        { key: 'base:0xb', symbol: 'USDC', valueUsd: 5 },
      ],
      positions: [],
    };
    const otherItems = {
      tokens: [{ key: 'eth:0xc', symbol: 'MYSTERY', valueUsd: 0, unpriced: true }],
      positions: [],
    };

    const deduped = dedupeCards([
      { cardId: 'h1', cardType: 'holdings-list', title: 'Holdings Breakdown', payload: sameItems },
      { cardId: 'h2', cardType: 'holdings-list', title: 'Dust Tokens (< $10)', payload: sameItems },
      { cardId: 'h3', cardType: 'holdings-list', title: 'Unpriced Tokens', payload: otherItems },
    ]);
    expect(deduped).toHaveLength(2);
    expect(deduped[0].cardId).toBe('h1');
    expect(deduped[0].title).toBe('Holdings Breakdown');
    expect(deduped[1].cardId).toBe('h3');
  });

  it('formats web_search labels with input-streaming guard, query truncation, and honest error state', () => {
    const streaming = formatToolStep({
      id: 'ws-stream',
      name: 'web_search',
      state: 'input-streaming',
      input: { query: 'Eth' },
    });
    expect(streaming.status).toBe('running');
    expect(streaming.runningLabel).toBe('Searching the web…');

    const active = formatToolStep({
      id: 'ws-run',
      name: 'web_search',
      state: 'input-available',
      input: { query: 'Ethereum Pectra upgrade timeline and EIP-7702 changes' },
    });
    expect(active.status).toBe('running');
    expect(active.runningLabel).toBe('Searching "Ethereum Pectra upgrade timelin…"…');

    const doneShort = formatToolStep({
      id: 'ws-done',
      name: 'web_search',
      state: 'output-available',
      input: { query: 'Ethereum Pectra' },
      output: { query: 'Ethereum Pectra', count: 3 },
      statusMeta: { toolCallId: 'ws-done', toolName: 'web_search', phase: 'completed', durationMs: 840 },
    });
    expect(doneShort.status).toBe('done');
    expect(doneShort.triggerDoneLabel).toBe('Searched "Ethereum Pectra"');
    expect(doneShort.railTitle).toBe('Web search');
    expect(doneShort.railDetail).toBe('3 sources · Ethereum Pectra');
    expect(doneShort.durationText).toBe('840 ms');

    const failed = formatToolStep({
      id: 'ws-err',
      name: 'web_search',
      state: 'output-available',
      input: { query: 'Aave governance' },
      output: { query: 'Aave governance', count: 0, error: 'Web search timed out.' },
      statusMeta: { toolCallId: 'ws-err', toolName: 'web_search', phase: 'error', durationMs: 12000, error: 'Web search timed out.' },
    });
    expect(failed.status).toBe('error');
    expect(failed.errorDetail).toBe('Web search timed out.');
    expect(failed.durationText).toBe('12.0 s');

    for (const step of [streaming, active, doneShort, failed]) {
      for (const text of [
        step.runningLabel,
        step.doneLabel,
        step.triggerDoneLabel,
        step.railTitle,
        step.railDetail ?? '',
      ]) {
        expect(text).not.toMatch(/web_search|output-available|input-streaming/);
      }
    }
  });
});
