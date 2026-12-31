import type { LanguageModelMiddleware } from 'ai';

export interface RepetitionGuardOptions {
  /** Minimum consecutive repeats of a short unit required to trip the circuit breaker (default: 8). */
  minRepeats?: number;
  /** Minimum unit length in characters (default: 2). */
  minUnitLength?: number;
  /** Maximum unit length in characters (default: 40). */
  maxUnitLength?: number;
  /** Rolling suffix window inspected for repetition (default: 360). */
  windowSize?: number;
}

const DEFAULT_MIN_REPEATS = 8;
const DEFAULT_MIN_UNIT_LEN = 2;
const DEFAULT_MAX_UNIT_LEN = 40;
const DEFAULT_WINDOW_SIZE = 360;

// Requires at least one Unicode letter (Latin, CJK, Greek, Cyrillic, etc.) so table dividers, zeros, and 0x addresses never false-positive.
const HAS_LETTER_RE = /\p{L}/u;

interface NormalizedMap {
  text: string;
  /** Maps each character index in `text` back to its starting index in the original string. */
  indexMap: number[];
}

/**
 * Collapses whitespace runs and optional spaces before hyphens (e.g. "de - de-" -> "de- de-")
 * while preserving an exact index map back to the original text so we can slice clean prefixes safely.
 */
function normalizeWithIndexMap(raw: string, collapseHyphenJitter: boolean): NormalizedMap {
  const chars: string[] = [];
  const indexMap: number[] = [];

  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i];
    if (/\s/.test(ch)) {
      if (chars.length > 0 && chars[chars.length - 1] !== ' ') {
        chars.push(' ');
        indexMap.push(i);
      }
      continue;
    }

    if (collapseHyphenJitter && ch === '-') {
      // Remove a space directly preceding '-' ("de - " -> "de-") so jittered hyphen tokens match cleanly.
      if (chars.length > 0 && chars[chars.length - 1] === ' ') {
        chars.pop();
        indexMap.pop();
      }
      chars.push('-');
      indexMap.push(i);
      continue;
    }

    chars.push(ch);
    indexMap.push(i);
  }

  return { text: chars.join(''), indexMap };
}

function findConsecutiveLoopStart(
  norm: string,
  minRepeats: number,
  minUnitLen: number,
  maxUnitLen: number,
): number | null {
  // Check both the exact end and trimmed trailing space/hyphen-space so partial final chunks still match.
  const endCandidates = [norm.length];
  let trimmedEnd = norm.length;
  while (trimmedEnd > 0 && norm[trimmedEnd - 1] === ' ') {
    trimmedEnd -= 1;
  }
  if (trimmedEnd < norm.length) {
    endCandidates.push(trimmedEnd);
  }

  for (const end of endCandidates) {
    const maxLen = Math.min(maxUnitLen, Math.floor(end / minRepeats));
    for (let unitLen = minUnitLen; unitLen <= maxLen; unitLen += 1) {
      const unit = norm.slice(end - unitLen, end);
      if (!HAS_LETTER_RE.test(unit)) continue;
      if (!unit.trim()) continue;

      let repeats = 1;
      let cursor = end - unitLen;
      while (cursor >= unitLen) {
        if (norm.slice(cursor - unitLen, cursor) === unit) {
          repeats += 1;
          cursor -= unitLen;
          continue;
        }
        // Allow a single space separator between repeated word units when unit itself has no trailing space.
        if (
          !unit.endsWith(' ') &&
          cursor > unitLen &&
          norm[cursor - 1] === ' ' &&
          norm.slice(cursor - 1 - unitLen, cursor - 1) === unit
        ) {
          repeats += 1;
          cursor -= unitLen + 1;
          continue;
        }
        break;
      }

      if (repeats >= minRepeats) {
        return cursor;
      }
    }
  }

  return null;
}

/**
 * Detects pathological consecutive repetition loops in generated text.
 * Returns the character index in `raw` where the degenerate repeated tail begins, or `null` if healthy.
 */
export function detectDegenerateRepetition(
  raw: string,
  options: RepetitionGuardOptions = {},
): number | null {
  const minRepeats = options.minRepeats ?? DEFAULT_MIN_REPEATS;
  const minUnitLen = options.minUnitLength ?? DEFAULT_MIN_UNIT_LEN;
  const maxUnitLen = options.maxUnitLength ?? DEFAULT_MAX_UNIT_LEN;

  if (raw.length < minUnitLen * minRepeats) return null;

  for (const collapseHyphenJitter of [false, true]) {
    const mapped = normalizeWithIndexMap(raw, collapseHyphenJitter);
    const loopStartNorm = findConsecutiveLoopStart(
      mapped.text,
      minRepeats,
      minUnitLen,
      maxUnitLen,
    );
    if (loopStartNorm !== null) {
      return mapped.indexMap[loopStartNorm] ?? 0;
    }
  }

  return null;
}

/**
 * Domain-agnostic AI SDK v4 middleware that circuit-breaks pathological streaming or non-streaming
 * autoregressive repetition loops cleanly without throwing or interfering with tools or reasoning.
 */
export function createRepetitionGuardMiddleware(
  options: RepetitionGuardOptions = {},
): LanguageModelMiddleware {
  const windowSize = options.windowSize ?? DEFAULT_WINDOW_SIZE;

  return {
    specificationVersion: 'v4',

    wrapGenerate: async ({ doGenerate }) => {
      const result = await doGenerate();
      const transformedContent = result.content.map((part) => {
        if (part.type !== 'text') return part;
        const loopStart = detectDegenerateRepetition(part.text, options);
        if (loopStart === null) return part;
        return {
          ...part,
          text: part.text.slice(0, loopStart).trimEnd(),
        };
      });

      return {
        ...result,
        content: transformedContent,
      };
    },

    wrapStream: async ({ doStream }) => {
      const { stream, ...rest } = await doStream();
      const stateById = new Map<string, { window: string; tripped: boolean }>();

      const guardedStream = stream.pipeThrough(
        new TransformStream({
          transform(chunk, controller) {
            if (chunk.type === 'text-start') {
              stateById.set(chunk.id, { window: '', tripped: false });
              controller.enqueue(chunk);
              return;
            }

            if (chunk.type === 'text-end') {
              stateById.delete(chunk.id);
              controller.enqueue(chunk);
              return;
            }

            if (chunk.type !== 'text-delta') {
              controller.enqueue(chunk);
              return;
            }

            let state = stateById.get(chunk.id);
            if (!state) {
              state = { window: '', tripped: false };
              stateById.set(chunk.id, state);
            }

            if (state.tripped) {
              // Suppress all further degenerate text-deltas while allowing text-end & finish cleanly.
              return;
            }

            const prevLen = state.window.length;
            const combined = state.window + chunk.delta;
            const loopStart = detectDegenerateRepetition(combined, options);

            if (loopStart !== null) {
              state.tripped = true;
              // If the triggering chunk itself started with clean text before the loop, preserve only that prefix.
              if (loopStart > prevLen) {
                const safePrefix = combined.slice(prevLen, loopStart).trimEnd();
                if (safePrefix) {
                  controller.enqueue({ ...chunk, delta: safePrefix });
                }
              }
              return;
            }

            state.window =
              combined.length > windowSize
                ? combined.slice(combined.length - windowSize)
                : combined;
            controller.enqueue(chunk);
          },
        }),
      );

      return {
        ...rest,
        stream: guardedStream,
      };
    },
  };
}
