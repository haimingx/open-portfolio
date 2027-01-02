'use client';

import type { ChatStatus } from 'ai';
import {
  AgentCardRenderer,
  type AgentMessageView,
  type AgentToolStatusPart,
  type CardRegistry,
} from '@/lib/agent-core/client';
import { SafeMarkdown } from './markdown';
import { extractInlineThoughtTags } from './thought-tags';
import {
  dedupeCards,
  formatToolStep,
  summarizeToolRun,
  type FormattedToolStep,
} from './tool-labels';

function ChevronIcon() {
  return (
    <svg
      width="11"
      height="11"
      viewBox="0 0 12 12"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      className="agent-step-chevron"
      aria-hidden="true"
    >
      <path d="M4.5 2.5L8 6L4.5 9.5" />
    </svg>
  );
}

type TimelineSegment =
  | { kind: 'reasoning'; id: string; text: string }
  | { kind: 'commentary'; id: string; text: string }
  | { kind: 'tools'; id: string; steps: FormattedToolStep[] }
  | { kind: 'answer'; id: string; text: string };

function isToolPart(part: { type: string }): boolean {
  return part.type.startsWith('tool-') || part.type === 'dynamic-tool';
}

function collectToolStatusMap(
  parts: AgentMessageView['message']['parts'],
): Map<string, AgentToolStatusPart> {
  const map = new Map<string, AgentToolStatusPart>();
  for (const part of parts) {
    if (part.type === 'data-tool-status' && 'data' in part && part.data) {
      const data = part.data as AgentToolStatusPart;
      if (data.toolCallId) {
        map.set(data.toolCallId, data);
      }
    }
  }
  return map;
}

function buildTimeline(message: AgentMessageView['message']): {
  segments: TimelineSegment[];
  hasAnyTool: boolean;
  hasActiveTool: boolean;
  hasAnswerText: boolean;
} {
  const parts = message.parts;
  const statusByCallId = collectToolStatusMap(parts);

  let lastToolPartIndex = -1;
  for (let i = 0; i < parts.length; i += 1) {
    if (typeof parts[i].type === 'string' && isToolPart(parts[i])) {
      lastToolPartIndex = i;
    }
  }

  const segments: TimelineSegment[] = [];
  let hasAnyTool = false;
  let hasActiveTool = false;
  let hasAnswerText = false;

  for (let i = 0; i < parts.length; i += 1) {
    const part = parts[i];
    if (typeof part.type !== 'string') continue;

    if (part.type === 'reasoning') {
      const rec = part as unknown as { text?: string };
      const text = typeof rec.text === 'string' ? rec.text.trim() : '';
      if (!text) continue;
      const prev = segments[segments.length - 1];
      if (prev && prev.kind === 'reasoning') {
        prev.text = `${prev.text}\n${text}`;
      } else {
        segments.push({ kind: 'reasoning', id: `r-${i}`, text });
      }
      continue;
    }

    if (isToolPart(part)) {
      const rec = part as unknown as Record<string, unknown>;
      const callId = String(rec.toolCallId ?? `tc-${i}`);
      const name =
        typeof rec.toolName === 'string'
          ? rec.toolName
          : part.type.replace(/^tool-/, '');
      const step = formatToolStep({
        id: callId,
        name,
        state: rec.state,
        input: rec.input ?? rec.args,
        output: rec.output ?? rec.result,
        errorText: typeof rec.errorText === 'string' ? rec.errorText : undefined,
        statusMeta: statusByCallId.get(callId),
      });
      hasAnyTool = true;
      if (step.status === 'running') hasActiveTool = true;

      const prev = segments[segments.length - 1];
      if (prev && prev.kind === 'tools') {
        prev.steps.push(step);
      } else {
        segments.push({ kind: 'tools', id: `tools-${i}`, steps: [step] });
      }
      continue;
    }

    if (part.type === 'text') {
      const rec = part as unknown as { text?: string };
      const rawText = typeof rec.text === 'string' ? rec.text : '';
      if (!rawText.trim()) continue;

      const { thoughts, cleanText } = extractInlineThoughtTags(rawText);
      for (let tIdx = 0; tIdx < thoughts.length; tIdx += 1) {
        const thoughtText = thoughts[tIdx];
        if (!thoughtText) continue;
        const prev = segments[segments.length - 1];
        if (prev && prev.kind === 'reasoning') {
          prev.text = `${prev.text}\n${thoughtText}`;
        } else {
          segments.push({ kind: 'reasoning', id: `r-${i}-${tIdx}`, text: thoughtText });
        }
      }

      if (!cleanText) continue;

      if (i < lastToolPartIndex) {
        const prev = segments[segments.length - 1];
        if (prev && prev.kind === 'commentary') {
          prev.text = `${prev.text}\n${cleanText}`;
        } else {
          segments.push({ kind: 'commentary', id: `c-${i}`, text: cleanText });
        }
      } else {
        hasAnswerText = true;
        const prev = segments[segments.length - 1];
        if (prev && prev.kind === 'answer') {
          prev.text = `${prev.text}\n\n${cleanText}`;
        } else {
          segments.push({ kind: 'answer', id: `a-${i}`, text: cleanText });
        }
      }
    }
  }

  return { segments, hasAnyTool, hasActiveTool, hasAnswerText };
}

function extractUserText(message: AgentMessageView['message']): string {
  return message.parts
    .filter((p): p is Extract<typeof p, { type: 'text' }> => p.type === 'text')
    .map((p) => p.text)
    .join('\n')
    .trim();
}

export function AgentMessages({
  messagesWithCards,
  cardRegistry,
  status,
  isStreaming = false,
}: {
  messagesWithCards: AgentMessageView[];
  cardRegistry: CardRegistry;
  status?: ChatStatus;
  isStreaming?: boolean;
}) {
  const lastView = messagesWithCards[messagesWithCards.length - 1];
  const needsSubmittedThinking =
    (status === 'submitted' || isStreaming) && (!lastView || lastView.message.role === 'user');

  return (
    <>
      {messagesWithCards.map(({ message, cards }, msgIdx) => {
        if (message.role === 'user') {
          const text = extractUserText(message);
          return (
            <div className="agent-msg" key={message.id}>
              <div className="agent-msg-user">{text}</div>
            </div>
          );
        }

        const isLastMessage = msgIdx === messagesWithCards.length - 1;
        const isMessageStreaming = isLastMessage && isStreaming;
        const { segments, hasAnyTool, hasActiveTool, hasAnswerText } = buildTimeline(message);
        const visibleCards = dedupeCards(cards);
        const dataCards = visibleCards.filter((card) => card.cardType !== 'web-sources');
        const citationCards = visibleCards.filter((card) => card.cardType === 'web-sources');
        const preAnswerSegments = segments.filter((seg) => seg.kind !== 'answer');
        const answerSegments = segments.filter((seg) => seg.kind === 'answer');
        const lastSegment = segments[segments.length - 1];
        const liveReasoningId =
          isMessageStreaming && lastSegment?.kind === 'reasoning' ? lastSegment.id : null;
        const isTrailingReasoningLive = liveReasoningId !== null;
        const showEmptyThinking = isMessageStreaming && segments.length === 0;
        const showSynthesizing =
          isMessageStreaming &&
          hasAnyTool &&
          !hasActiveTool &&
          !hasAnswerText &&
          !isTrailingReasoningLive;
        // Defer citation cards during active streaming until answer text arrives so links never float below empty prose.
        const showCitationCards =
          citationCards.length > 0 && (hasAnswerText || !isMessageStreaming);

        return (
          <div className="agent-msg agent-msg-assistant" key={message.id} data-role="assistant">
            {preAnswerSegments.map((seg) => {
              if (seg.kind === 'reasoning') {
                if (!seg.text.trim()) return null;
                const isLiveReasoning = seg.id === liveReasoningId;
                return (
                  <details
                    key={seg.id}
                    className="agent-reasoning"
                    data-testid="agent-reasoning"
                    data-streaming={isLiveReasoning ? 'true' : undefined}
                  >
                    <summary
                      className={
                        isLiveReasoning
                          ? 'agent-step-trigger agent-reasoning-live'
                          : 'agent-step-trigger'
                      }
                    >
                      {isLiveReasoning && (
                        <span className="agent-tools-dot" aria-hidden="true" />
                      )}
                      <span>{isLiveReasoning ? 'Thinking\u2026' : 'Thought'}</span>
                      <ChevronIcon />
                    </summary>
                    <div className="agent-reasoning-body">{seg.text}</div>
                  </details>
                );
              }

              if (seg.kind === 'commentary') {
                return (
                  <div
                    key={seg.id}
                    className="agent-commentary"
                    data-testid="agent-commentary"
                  >
                    {seg.text}
                  </div>
                );
              }

              if (seg.kind === 'tools') {
                const summary = summarizeToolRun(seg.steps);
                if (summary.active) {
                  return (
                    <div
                      key={seg.id}
                      className="agent-tools-live"
                      role="status"
                      data-testid="agent-tools-live"
                    >
                      <span className="agent-tools-dot" aria-hidden="true" />
                      <span>{summary.activeLabel}</span>
                    </div>
                  );
                }

                return (
                  <details
                    key={seg.id}
                    className="agent-step-disclosure"
                    data-testid="agent-tools-details"
                  >
                    <summary className="agent-step-trigger">
                      <span>{summary.summaryText}</span>
                      {summary.warningBadge && (
                        <span
                          className="agent-step-badge agent-step-badge-warn"
                          data-testid="agent-tools-warning"
                        >
                          {summary.warningBadge}
                        </span>
                      )}
                      <ChevronIcon />
                    </summary>
                    <div className="agent-step-rail" data-testid="agent-step-rail">
                      {seg.steps.map((t) => (
                        <div key={t.id} className="agent-step-item">
                          <div className="agent-step-row">
                            <span className="agent-step-meta">
                              <span className="agent-step-title">{t.railTitle}</span>
                              {t.railDetail && (
                                <span className="agent-step-detail">{t.railDetail}</span>
                              )}
                            </span>
                            <span className="agent-step-right">
                              {t.durationText && (
                                <span className="agent-step-duration">{t.durationText}</span>
                              )}
                              {t.status === 'error' ? (
                                <span
                                  className="agent-step-pill agent-step-pill-err"
                                  aria-label="Error"
                                >
                                  Error
                                </span>
                              ) : t.status === 'partial' ? (
                                <span
                                  className="agent-step-pill agent-step-pill-warn"
                                  aria-label="Partial"
                                >
                                  Partial
                                </span>
                              ) : (
                                <span className="agent-tools-ok" aria-label="Completed">
                                  ✓
                                </span>
                              )}
                            </span>
                          </div>
                          {t.errorDetail && (
                            <div className="agent-step-err-note">{t.errorDetail}</div>
                          )}
                        </div>
                      ))}
                    </div>
                  </details>
                );
              }

              return null;
            })}

            {dataCards.map((card) => (
              <AgentCardRenderer key={card.cardId} card={card} registry={cardRegistry} />
            ))}

            {showEmptyThinking && (
              <div
                className="agent-status-shimmer"
                role="status"
                data-testid="agent-thinking-indicator"
              >
                <span className="agent-tools-dot" aria-hidden="true" />
                <span>Thinking…</span>
              </div>
            )}

            {showSynthesizing && (
              <div
                className="agent-status-shimmer"
                role="status"
                data-testid="agent-synthesizing-indicator"
              >
                <span className="agent-tools-dot" aria-hidden="true" />
                <span>Synthesizing findings…</span>
              </div>
            )}

            {answerSegments.map((seg) => (
              <SafeMarkdown key={seg.id} content={seg.text} />
            ))}

            {showCitationCards &&
              citationCards.map((card) => (
                <AgentCardRenderer key={card.cardId} card={card} registry={cardRegistry} />
              ))}
          </div>
        );
      })}

      {needsSubmittedThinking && (
        <div className="agent-msg agent-msg-assistant" data-role="assistant">
          <div
            className="agent-status-shimmer"
            role="status"
            data-testid="agent-thinking-indicator"
          >
            <span className="agent-tools-dot" aria-hidden="true" />
            <span>Thinking…</span>
          </div>
        </div>
      )}
    </>
  );
}
