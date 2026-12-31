import { describe, expect, it } from 'vitest';
import { extractInlineThoughtTags } from './thought-tags';

describe('extractInlineThoughtTags', () => {
  it('strips empty <thought> </thought> and <think> tags cleanly with zero thoughts emitted', () => {
    expect(extractInlineThoughtTags('<thought> </thought>The portfolio shows $10,600.')).toEqual({
      thoughts: [],
      cleanText: 'The portfolio shows $10,600.',
    });

    expect(extractInlineThoughtTags('<think>\n  \t</think>  Ready.')).toEqual({
      thoughts: [],
      cleanText: 'Ready.',
    });

    expect(extractInlineThoughtTags('<thought> </thought>')).toEqual({
      thoughts: [],
      cleanText: '',
    });
  });

  it('extracts non-empty <thought> and <think> blocks from legacy messages', () => {
    expect(
      extractInlineThoughtTags('<thought>Checking Base positions</thought>\nThe portfolio shows Base.'),
    ).toEqual({
      thoughts: ['Checking Base positions'],
      cleanText: 'The portfolio shows Base.',
    });

    expect(
      extractInlineThoughtTags('<think>Step 1</think> <thought>Step 2</thought>\nDone.'),
    ).toEqual({
      thoughts: ['Step 1', 'Step 2'],
      cleanText: 'Done.',
    });
  });

  it('preserves <thought> and <think> inside inline code spans and fenced code blocks', () => {
    const inlineExample = 'Strip `<thought>...</thought>` and `<think>` tags when rendering.';
    expect(extractInlineThoughtTags(inlineExample)).toEqual({
      thoughts: [],
      cleanText: inlineExample,
    });

    const fencedExample = 'Example:\n```xml\n<thought>keep me</thought>\n```\nDone.';
    expect(extractInlineThoughtTags(fencedExample)).toEqual({
      thoughts: [],
      cleanText: fencedExample,
    });

    const mixed =
      '<thought>Real reasoning</thought>Use `<thought>example</thought>` in docs.';
    expect(extractInlineThoughtTags(mixed)).toEqual({
      thoughts: ['Real reasoning'],
      cleanText: 'Use `<thought>example</thought>` in docs.',
    });
  });
});
