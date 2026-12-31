import type { AgentActionPart, AgentUIMessage } from '../types';

export type ActionHandler<TArgs extends Record<string, unknown> = Record<string, unknown>> = (
  args: TArgs,
  action: AgentActionPart<TArgs>,
) => void | Promise<void>;

export type ActionHandlerMap = Record<string, ActionHandler>;

export interface ActionDispatchResult {
  status: 'dispatched' | 'duplicate' | 'unhandled';
  actionId: string;
  name: string;
}

export interface ActionDispatcher {
  dispatch(action: AgentActionPart): ActionDispatchResult;
  markSeen(actionIds: Iterable<string>): void;
  hasSeen(actionId: string): boolean;
  setHandlers(handlers: ActionHandlerMap): void;
  reset(): void;
}

export function createActionDispatcher(initialHandlers: ActionHandlerMap = {}): ActionDispatcher {
  const seen = new Set<string>();
  let handlers: ActionHandlerMap = { ...initialHandlers };

  return {
    dispatch(action: AgentActionPart): ActionDispatchResult {
      if (seen.has(action.actionId)) {
        return { status: 'duplicate', actionId: action.actionId, name: action.name };
      }
      // Record before invoking so concurrent or re-entrant replays remain idempotent.
      seen.add(action.actionId);

      const handler = handlers[action.name];
      if (!handler) {
        return { status: 'unhandled', actionId: action.actionId, name: action.name };
      }

      void handler(action.args, action);
      return { status: 'dispatched', actionId: action.actionId, name: action.name };
    },

    markSeen(actionIds: Iterable<string>): void {
      for (const id of actionIds) {
        if (id) seen.add(id);
      }
    },

    hasSeen(actionId: string): boolean {
      return seen.has(actionId);
    },

    setHandlers(nextHandlers: ActionHandlerMap): void {
      handlers = { ...nextHandlers };
    },

    reset(): void {
      seen.clear();
    },
  };
}

export function extractActionIds(messages: readonly Pick<AgentUIMessage, 'parts'>[]): string[] {
  const ids: string[] = [];
  for (const message of messages) {
    for (const part of message.parts) {
      if (part.type === 'data-ui-action' && part.data?.actionId) {
        ids.push(part.data.actionId);
      }
    }
  }
  return ids;
}
