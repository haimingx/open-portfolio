'use client';

import type { ChatStatus } from 'ai';
import {
  AgentCardRenderer,
  type AgentMessageView,
  type AgentToolStatusPart,
  type CardRegistry,
} from '@/lib/agent-core/client';
import {
  buildActivityTrace,
  resolveTurnStreamPhase,
  stripModelControlMarkup,
  type TimelineSegmentKind,
  type TurnTimelineSegment,
} from './chat-state';
import { SafeMarkdown } from './markdown';
import { extractInlineThoughtTags } from './thought-tags';
import { filterTurnCards, formatToolStep } from './tool-labels';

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

function StreamWaitingDot() {
  return (
    <div
      className="agent-stream-waiting"
      role="status"
      aria-label="Generating response"
      data-testid="agent-stream-dot"
    >
      <span className="agent-stream-dot" aria-hidden="true" />
    </div>
  );
}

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
  segments: TurnTimelineSegment[];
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

  const segments: TurnTimelineSegment[] = [];
  let hasAnyTool = false;
  let hasActiveTool = false;
  let hasAnswerText = false;

  for (let i = 0; i < parts.length; i += 1) {
    const part = parts[i];
    if (typeof part.type !== 'string') continue;

    if (part.type === 'reasoning') {
      const rec = part as unknown as { text?: string };
      const text =
        typeof rec.text === 'string' ? stripModelControlMarkup(rec.text).trim() : '';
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

      const { thoughts, cleanText: rawCleanText } = extractInlineThoughtTags(rawText);
      for (let tIdx = 0; tIdx < thoughts.length; tIdx += 1) {
        const thoughtText = stripModelControlMarkup(thoughts[tIdx]).trim();
        if (!thoughtText) continue;
        const prev = segments[segments.length - 1];
        if (prev && prev.kind === 'reasoning') {
          prev.text = `${prev.text}\n${thoughtText}`;
        } else {
          segments.push({ kind: 'reasoning', id: `r-${i}-${tIdx}`, text: thoughtText });
        }
      }

      const cleanText = stripModelControlMarkup(rawCleanText);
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
  const needsSubmittedWaiting =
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
        const { segments, hasAnswerText } = buildTimeline(message);
        const visibleCards = filterTurnCards(cards);
        const dataCards = visibleCards.filter((card) => card.cardType !== 'web-sources');
        const citationCards = visibleCards.filter((card) => card.cardType === 'web-sources');
        const answerSegments = segments.filter((seg) => seg.kind === 'answer');
        const activityTrace = buildActivityTrace({ segments, isMessageStreaming });
        const lastSegment = segments[segments.length - 1];
        const lastSegmentKind: TimelineSegmentKind | null = lastSegment?.kind ?? null;
        const streamPhase = resolveTurnStreamPhase({
          status: isLastMessage ? status : undefined,
          isStreaming: isMessageStreaming,
          lastSegmentKind,
          hasActiveTool: Boolean(activityTrace?.hasActiveTool),
          hasAnswerText,
          isTrailingReasoningLive: Boolean(activityTrace?.isTrailingReasoningLive),
        });
        // Defer citation cards during active streaming until answer text arrives so links never float below empty prose.
        const showCitationCards =
          citationCards.length > 0 && (hasAnswerText || !isMessageStreaming);

        return (
          <div className="agent-msg agent-msg-assistant" key={message.id} data-role="assistant">
            {activityTrace && (
              <details
                className="agent-step-disclosure agent-activity-trace"
                data-testid="agent-activity-trace"
                data-streaming={activityTrace.isLive ? 'true' : undefined}
              >
                <summary
                  className={
                    activityTrace.isLive
                      ? 'agent-step-trigger agent-trace-live'
                      : 'agent-step-trigger'
                  }
                  role={activityTrace.isLive ? 'status' : undefined}
                  data-testid={activityTrace.hasActiveTool ? 'agent-tools-live' : undefined}
                >
                  {activityTrace.isLive && (
                    <span className="agent-step-pulse-dot" aria-hidden="true" />
                  )}
                  <span className="agent-trace-label">{activityTrace.headerLabel}</span>
                  {activityTrace.warningBadge && (
                    <span
                      className="agent-step-badge agent-step-badge-warn"
                      data-testid="agent-tools-warning"
                    >
                      {activityTrace.warningBadge}
                    </span>
                  )}
                  <ChevronIcon />
                </summary>
                <div className="agent-step-rail" data-testid="agent-step-rail">
                  {activityTrace.entries.map((entry) => {
                    if (entry.kind === 'thought') {
                      return (
                        <div
                          key={entry.id}
                          className="agent-trace-thought"
                          data-testid="agent-trace-thought"
                        >
                          <div className="agent-trace-thought-label">Thought</div>
                          <div className="agent-trace-thought-body">{entry.text}</div>
                        </div>
                      );
                    }

                    if (entry.kind === 'commentary') {
                      return (
                        <div
                          key={entry.id}
                          className="agent-trace-commentary"
                          data-testid="agent-commentary"
                        >
                          {entry.text}
                        </div>
                      );
                    }

                    const t = entry.step;
                    return (
                      <div key={entry.id} className="agent-step-item">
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
                            {t.status === 'running' ? (
                              <span
                                className="agent-step-pill agent-step-pill-retried"
                                aria-label="Running"
                              >
                                Running
                              </span>
                            ) : t.status === 'error' ? (
                              entry.recovered ? (
                                <span
                                  className="agent-step-pill agent-step-pill-retried"
                                  aria-label="Retried"
                                >
                                  Retried
                                </span>
                              ) : (
                                <span
                                  className="agent-step-pill agent-step-pill-err"
                                  aria-label="Error"
                                >
                                  Error
                                </span>
                              )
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
                    );
                  })}
                </div>
              </details>
            )}

            {dataCards.map((card) => (
              <AgentCardRenderer key={card.cardId} card={card} registry={cardRegistry} />
            ))}

            {streamPhase === 'waiting' && <StreamWaitingDot />}

            {answerSegments.map((seg, idx) => (
              <SafeMarkdown
                key={seg.id}
                content={seg.text}
                isStreaming={streamPhase === 'streaming-text' && idx === answerSegments.length - 1}
              />
            ))}

            {showCitationCards &&
              citationCards.map((card) => (
                <AgentCardRenderer key={card.cardId} card={card} registry={cardRegistry} />
              ))}
          </div>
        );
      })}

      {needsSubmittedWaiting && (
        <div className="agent-msg agent-msg-assistant" data-role="assistant">
          <StreamWaitingDot />
        </div>
      )}
    </>
  );
}
