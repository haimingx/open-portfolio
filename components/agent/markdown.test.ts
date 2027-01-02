import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { SafeMarkdown, preprocessMarkdown, sanitizeMarkdownHref } from './markdown';

const renderMd = (content: string, isStreaming?: boolean) =>
  renderToStaticMarkup(createElement(SafeMarkdown, { content, isStreaming }));

describe('SafeMarkdown GFM, CJK emphasis, TeX normalization, and safety invariants', () => {
  it('renders thematic breaks (---) as <hr> and h1..h6 headings cleanly as h2..h6', () => {
    const html = renderMd(
      '# Title\n\n## Section\n\n### Group\n\n#### Subsection\n\n---\n\n##### Detail\n\n###### Footnote',
    );
    expect(html).toContain('<h2>Title</h2>');
    expect(html).toContain('<h3>Section</h3>');
    expect(html).toContain('<h4>Group</h4>');
    expect(html).toContain('<h5>Subsection</h5>');
    expect(html).toContain('<hr/>');
    expect(html).toContain('<h6>Detail</h6>');
    expect(html).toContain('<h6>Footnote</h6>');
    expect(html).not.toContain('<h1>');
    expect(html).not.toContain('####');
    expect(html).not.toContain('---');
  });

  it('normalizes inline and block TeX symbol spans into crisp Unicode arrows and operators', () => {
    const md = [
      '| Metric | Trend | Note |',
      '| --- | --- | --- |',
      '| Supply | $\\downarrow$ | $2 \\times$ buffer |',
      '| Pair | $\\leftrightarrow$ | $\\ge 1.5$ and $\\le 3.0$ |',
      '| Flow | $\\rightarrow$ | $\\approx 4.02\\%$ (\\(\\Delta\\)) |',
      '| Yield | $\\uparrow$ | $\\pm 0.5\\%$ $\\neq 0$ |',
      '',
      '$$\\Rightarrow$$ and \\(\\Leftarrow\\) and \\(\\Leftrightarrow\\) and $\\to$ and $\\gets$ and $\\cdot$ and $\\infty$ and $\\sim$ and $\\%$',
    ].join('\n');

    const html = renderMd(md);
    expect(html).toContain('<div class="agent-md-table-wrap"><table class="agent-md-table">');
    expect(html).toContain('\u2193'); // down arrow
    expect(html).toContain('\u2194'); // left-right arrow
    expect(html).toContain('\u2192'); // right arrow
    expect(html).toContain('\u2191'); // up arrow
    expect(html).toContain('\u21d2'); // double right arrow
    expect(html).toContain('\u21d0'); // double left arrow
    expect(html).toContain('\u21d4'); // double left-right arrow
    expect(html).toContain('\u2190'); // left arrow
    expect(html).toContain('\u00d7'); // times
    expect(html).toContain('\u2265 1.5');
    expect(html).toContain('\u2264 3.0');
    expect(html).toContain('\u2248 4.02%');
    expect(html).toContain('\u0394'); // Delta
    expect(html).toContain('\u00b1 0.5%');
    expect(html).toContain('\u2260 0');
    expect(html).toContain('\u00b7'); // cdot
    expect(html).toContain('\u221e'); // infty
    expect(html).not.toContain('$\\');
    expect(html).not.toContain('\\rightarrow');
    expect(html).not.toContain('\\downarrow');
    expect(html).not.toContain('\\leftrightarrow');
    expect(html).not.toContain('\\uparrow');
  });

  it('guarantees 100% USD currency safety including multiple prices and mixed prices + TeX on one line', () => {
    const currencyOnly =
      'ETH rose from $1,500 to $2,000, delta -$63.54 (+4.02%), dust at $0.01428, and BTC from $80,000 to $90,000.';
    expect(preprocessMarkdown(currencyOnly)).toBe(currencyOnly);
    const htmlOnly = renderMd(currencyOnly);
    expect(htmlOnly).toContain('from $1,500 to $2,000');
    expect(htmlOnly).toContain('-$63.54 (+4.02%)');
    expect(htmlOnly).toContain('$0.01428');

    // Mixed USD price + TeX arrow on the same line and inside tight pipe table cells
    const mixedLine = 'Range: $1,500 $\\leftrightarrow$ $2,000 ($\\uparrow$ 33.3%) and $\\approx \\$1,628.98$';
    expect(preprocessMarkdown(mixedLine)).toBe(
      'Range: $1,500 \u2194 $2,000 (\u2191 33.3%) and \u2248 $1,628.98',
    );
    const tightTable = '| $1,500 | $\\downarrow$ | $2,000 |';
    expect(preprocessMarkdown(tightTable)).toBe('| $1,500 | \u2193 | $2,000 |');
  });

  it('renders CJK curly-quote bolding without bleed and handles trailing space after CJK punctuation', () => {
    // Use \uXXXX escapes so source files contain zero raw CJK characters.
    const termA = '\u201c\u91d1\u878d\u7ed3\u7b97\u5c42\u201d';
    const termB = '\u201c\u673a\u6784\u914d\u7f6e\u201d';
    const conj = '\u548c';
    const tail = '\u4e3a\u4e3b\u3002';
    const curlyHtml = renderMd(`1. **${termA}**${conj}**${termB}**${tail}`);
    expect(curlyHtml).toContain(
      `<li><strong>${termA}</strong>${conj}<strong>${termB}</strong>${tail}</li>`,
    );
    expect(curlyHtml).not.toContain('**');

    const pairHtml = renderMd(`**\u201cA\u201d**\u548c**\u201cB\u201d**`);
    expect(pairHtml).toContain('<strong>\u201cA\u201d</strong>\u548c<strong>\u201cB\u201d</strong>');

    const cjkNote = '\u6ce8\uff1a\u6570\u636e\u57fa\u4e8e\u94fe\u4e0a\u5b9e\u65f6\u62a5\u4ef7\u3002';
    const html1 = renderMd(`*${cjkNote}*`);
    expect(html1).toContain(`<em>${cjkNote}</em>`);
    expect(html1).not.toContain('*');

    const html2 = renderMd(`*${cjkNote} *`);
    expect(html2).toContain(`<em>${cjkNote}</em>`);
    expect(html2).not.toContain('*');

    const cjkItalic = '\u91cd\u70b9\u5185\u5bb9';
    const cjkBold = '\u5173\u952e\u63d0\u793a\u3002';
    const html3 = renderMd(
      `\u8fd9\u662f*${cjkItalic}*\u548c**${cjkBold} **\u8bf7\u6ce8\u610f`,
    );
    expect(html3).toContain(`<em>${cjkItalic}</em>`);
    expect(html3).toContain(`<strong>${cjkBold}</strong>`);
  });

  it('preserves inline code spans, multi-backtick spans, and fenced code blocks (including unclosed streaming fences)', () => {
    const inlineCode = renderMd(
      'Keep `$\\rightarrow$`, `` `$\\uparrow$` ``, `*not italic*`, and `**not bold**` literal.',
    );
    expect(inlineCode).toContain('<code>$\\rightarrow$</code>');
    expect(inlineCode).toContain('<code>`$\\uparrow$`</code>');
    expect(inlineCode).toContain('<code>*not italic*</code>');
    expect(inlineCode).toContain('<code>**not bold**</code>');
    expect(inlineCode).not.toContain('<em>');
    expect(inlineCode).not.toContain('<strong>');

    const fenced = renderMd('```tex\n$\\rightarrow$ and $\\downarrow$\n```\n\nOutside: $\\rightarrow$');
    expect(fenced).toContain('$\\rightarrow$ and $\\downarrow$');
    expect(fenced).toContain('<p>Outside: \u2192</p>');

    // Unclosed fence during live streaming still keeps code untouched
    const streamingUnclosed = '```tex\n$\\leftrightarrow$';
    expect(preprocessMarkdown(streamingUnclosed)).toBe(streamingUnclosed);

    const mathHtml = renderMd('Formula: 2 * 3 * 4 = 24 and 2 * 3 = 6');
    expect(mathHtml).toContain('2 * 3 * 4 = 24');
    expect(mathHtml).toContain('2 * 3 = 6');
    expect(mathHtml).not.toContain('<em>');
  });

  it('renders blockquotes, strikethrough, nested lists, and strictly sanitized links without dangerouslySetInnerHTML', () => {
    const html = renderMd(
      [
        '> Key insight on ~~legacy~~ current collateral.',
        '',
        '- Parent item',
        '  - Nested child',
        '    - Deep item',
        '',
        '[Docs](https://openportfolio.io) [Internal](/vitalik.eth) [BadJS](javascript:alert(1)) [BadData](data:text/html,hi) [ProtoRel](//evil.example)',
        '',
        '![Tracker](https://evil.example/pixel.png)',
        '',
        '<script>alert("block-xss")</script>',
        '',
        'Inline <script>alert("xss")</script> *safe*',
      ].join('\n'),
    );

    expect(html).toContain('<blockquote>');
    expect(html).toContain('<del>legacy</del>');
    expect(html).toContain('<ul>');
    expect(html).toContain('Nested child');
    expect(html).toContain('Deep item');
    expect(html).toContain(
      '<a href="https://openportfolio.io" target="_blank" rel="noopener noreferrer">Docs</a>',
    );
    expect(html).toContain('<a href="/vitalik.eth">Internal</a>');
    expect(html).not.toContain('javascript:');
    expect(html).not.toContain('data:text/html');
    expect(html).not.toContain('//evil.example');
    expect(html).toContain('<span>BadJS</span>');
    expect(html).toContain('<span>BadData</span>');
    expect(html).toContain('<span>ProtoRel</span>');
    expect(html).not.toContain('<img');
    expect(html).toContain('<span>Tracker</span>');
    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;script&gt;');
    expect(html).toContain('<em>safe</em>');

    expect(sanitizeMarkdownHref('https://example.com')).toBe('https://example.com');
    expect(sanitizeMarkdownHref('/0xabc')).toBe('/0xabc');
    expect(sanitizeMarkdownHref('#tokens')).toBe('#tokens');
    expect(sanitizeMarkdownHref('javascript:alert(1)')).toBeNull();
    expect(sanitizeMarkdownHref('data:text/html,1')).toBeNull();
    expect(sanitizeMarkdownHref('//evil.com')).toBeNull();
  });

  it('sets data-streaming="true" strictly while isStreaming is true without altering markdown content', () => {
    const idleHtml = renderMd('ETH is trading near $3,120.\n\n- Spot liquidity remains deep');
    expect(idleHtml).toContain('<div class="agent-md">');
    expect(idleHtml).not.toContain('data-streaming="true"');

    const streamingHtml = renderMd(
      'ETH is trading near $3,120.\n\n- Spot liquidity remains deep',
      true,
    );
    expect(streamingHtml).toContain('<div class="agent-md" data-streaming="true">');
    expect(streamingHtml).toContain('<p>ETH is trading near $3,120.</p>');
    expect(streamingHtml).toContain('<li>Spot liquidity remains deep</li>');
  });
});
