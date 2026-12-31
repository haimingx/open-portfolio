'use client';

import { createElement, type ComponentType, type ReactNode } from 'react';
import type { AgentCardPart } from '../types';

export type CardRendererComponent<TPayload = unknown> = ComponentType<{
  card: AgentCardPart<TPayload>;
}>;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type CardComponentMap = Record<string, CardRendererComponent<any>>;

export interface CardRegistry {
  get(cardType: string): CardRendererComponent | undefined;
  has(cardType: string): boolean;
  listTypes(): string[];
}

export function createCardRegistry(map: CardComponentMap): CardRegistry {
  const entries = new Map<string, CardRendererComponent>(Object.entries(map));
  return {
    get(cardType: string): CardRendererComponent | undefined {
      return entries.get(cardType);
    },
    has(cardType: string): boolean {
      return entries.has(cardType);
    },
    listTypes(): string[] {
      return Array.from(entries.keys());
    },
  };
}

export interface AgentCardRendererProps {
  card: AgentCardPart;
  registry: CardRegistry;
  fallback?: ReactNode | ((card: AgentCardPart) => ReactNode);
}

export function AgentCardRenderer({ card, registry, fallback }: AgentCardRendererProps): ReactNode {
  const renderer = registry.get(card.cardType);
  if (renderer) {
    return createElement(renderer, { card });
  }
  if (typeof fallback === 'function') {
    return fallback(card);
  }
  if (fallback !== undefined) {
    return fallback;
  }
  return <div data-agent-card-fallback={card.cardType}>{card.title ?? card.cardType}</div>;
}
