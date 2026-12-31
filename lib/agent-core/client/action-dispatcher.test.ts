import { describe, expect, it, vi } from 'vitest';
import type { AgentActionPart, AgentUIMessage } from '../types';
import { createActionDispatcher, extractActionIds } from './action-dispatcher';

describe('action-dispatcher', () => {
  it('dispatches a new action once and deduplicates repeated actionIds', () => {
    const filterHandler = vi.fn();
    const dispatcher = createActionDispatcher({ ui_filter: filterHandler });

    const action: AgentActionPart = {
      actionId: 'act-1',
      name: 'ui_filter',
      args: { chain: 'arb' },
    };

    expect(dispatcher.dispatch(action)).toEqual({
      status: 'dispatched',
      actionId: 'act-1',
      name: 'ui_filter',
    });
    expect(dispatcher.dispatch(action)).toEqual({
      status: 'duplicate',
      actionId: 'act-1',
      name: 'ui_filter',
    });
    expect(filterHandler).toHaveBeenCalledTimes(1);
    expect(filterHandler).toHaveBeenCalledWith({ chain: 'arb' }, action);
  });

  it('never replays historical actions after markSeen is seeded from loaded messages', () => {
    const navHandler = vi.fn();
    const dispatcher = createActionDispatcher({ ui_navigate: navHandler });

    const history: AgentUIMessage[] = [
      {
        id: 'm1',
        role: 'assistant',
        parts: [
          { type: 'text', text: 'Opening Arbitrum view.' },
          {
            type: 'data-ui-action',
            data: { actionId: 'hist-act-1', name: 'ui_navigate', args: { to: '/arb' } },
          },
        ],
      },
    ];

    const seenIds = extractActionIds(history);
    expect(seenIds).toEqual(['hist-act-1']);
    dispatcher.markSeen(seenIds);

    expect(dispatcher.hasSeen('hist-act-1')).toBe(true);
    const replayResult = dispatcher.dispatch({
      actionId: 'hist-act-1',
      name: 'ui_navigate',
      args: { to: '/arb' },
    });
    expect(replayResult.status).toBe('duplicate');
    expect(navHandler).not.toHaveBeenCalled();

    // Fresh action with a new id still fires normally.
    const freshResult = dispatcher.dispatch({
      actionId: 'live-act-2',
      name: 'ui_navigate',
      args: { to: '/eth' },
    });
    expect(freshResult.status).toBe('dispatched');
    expect(navHandler).toHaveBeenCalledTimes(1);
  });

  it('reports unhandled actions, updates handlers dynamically, and supports reset', () => {
    const dispatcher = createActionDispatcher({});
    const res = dispatcher.dispatch({ actionId: 'a1', name: 'unknown_action', args: {} });
    expect(res.status).toBe('unhandled');

    const laterHandler = vi.fn();
    dispatcher.setHandlers({ dynamic_action: laterHandler });
    dispatcher.dispatch({ actionId: 'a2', name: 'dynamic_action', args: { ok: true } });
    expect(laterHandler).toHaveBeenCalledTimes(1);

    dispatcher.reset();
    expect(dispatcher.hasSeen('a2')).toBe(false);
    dispatcher.dispatch({ actionId: 'a2', name: 'dynamic_action', args: { ok: true } });
    expect(laterHandler).toHaveBeenCalledTimes(2);
  });
});
