export interface ExtractedThoughtTags {
  thoughts: string[];
  cleanText: string;
}

const THOUGHT_BLOCK_RE = /<(thought|think)>([\s\S]*?)<\/\1>/gi;

/**
 * Splits Markdown into protected code spans (fenced ```...``` and inline `...`) and plain prose
 * so <thought>/<think> tags inside code examples are never modified.
 */
function splitProtectedCode(input: string): Array<{ isCode: boolean; text: string }> {
  const segments: Array<{ isCode: boolean; text: string }> = [];
  let cursor = 0;
  let proseStart = 0;

  while (cursor < input.length) {
    if (input[cursor] !== '`') {
      cursor += 1;
      continue;
    }

    let ticks = 0;
    while (cursor + ticks < input.length && input[cursor + ticks] === '`') {
      ticks += 1;
    }
    const fence = '`'.repeat(ticks);
    const closeIdx = input.indexOf(fence, cursor + ticks);
    if (closeIdx === -1) {
      cursor += ticks;
      continue;
    }

    if (cursor > proseStart) {
      segments.push({ isCode: false, text: input.slice(proseStart, cursor) });
    }
    const endIdx = closeIdx + ticks;
    segments.push({ isCode: true, text: input.slice(cursor, endIdx) });
    cursor = endIdx;
    proseStart = endIdx;
  }

  if (proseStart < input.length) {
    segments.push({ isCode: false, text: input.slice(proseStart) });
  }

  return segments;
}

/**
 * Defense-in-depth extractor for inline <thought>...</thought> and <think>...</think> blocks
 * (including legacy stored sessions), stripping whitespace-only tags while preserving code spans.
 */
export function extractInlineThoughtTags(raw: string): ExtractedThoughtTags {
  if (!raw || (!raw.includes('<') && !raw.includes('>'))) {
    return { thoughts: [], cleanText: raw.trim() };
  }

  const thoughts: string[] = [];
  const rebuilt: string[] = [];

  for (const segment of splitProtectedCode(raw)) {
    if (segment.isCode) {
      rebuilt.push(segment.text);
      continue;
    }

    THOUGHT_BLOCK_RE.lastIndex = 0;
    const cleaned = segment.text.replace(
      THOUGHT_BLOCK_RE,
      (_match, _tag: string, inner: string, offset: number, full: string) => {
        const trimmed = inner.trim();
        if (trimmed) {
          thoughts.push(trimmed);
        }
        const prevChar = offset > 0 ? full[offset - 1] : '';
        const nextChar = full[offset + _match.length] ?? '';
        // Avoid collapsing two adjacent words into one when a tag sat inline between them.
        if (prevChar && nextChar && !/\s/.test(prevChar) && !/\s/.test(nextChar)) {
          return ' ';
        }
        return '';
      },
    );

    rebuilt.push(cleaned);
  }

  const cleanText = rebuilt
    .join('')
    // Collapse accidental double spaces left behind where an inline tag was removed, without disturbing indentation.
    .replace(/([^\n ]) {2,}([^\n ])/g, '$1 $2')
    .replace(/^\s+/, '')
    .trimEnd();

  return { thoughts, cleanText };
}
