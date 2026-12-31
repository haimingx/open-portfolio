import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { SafeMarkdown } from './markdown';

const renderMd = (content: string) =>
  renderToStaticMarkup(createElement(SafeMarkdown, { content }));

describe('SafeMarkdown CJK emphasis and safety invariants', () => {
  it('renders CJK italic and bold cleanly with full-width punctuation and stray trailing space before closing asterisk', () => {
    // Use Unicode escapes so the test exercises real CJK + full-width punctuation without raw CJK source literals.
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

  it('preserves inline code immunity, spaced arithmetic expressions, and unordered lists', () => {
    const codeHtml = renderMd('Keep `*not italic*` and `**not bold**` literal.');
    expect(codeHtml).toContain('<code>*not italic*</code>');
    expect(codeHtml).toContain('<code>**not bold**</code>');
    expect(codeHtml).not.toContain('<em>');
    expect(codeHtml).not.toContain('<strong>');

    const mathHtml = renderMd('Formula: 2 * 3 * 4 = 24 and 2 * 3 = 6');
    expect(mathHtml).toContain('2 * 3 * 4 = 24');
    expect(mathHtml).toContain('2 * 3 = 6');
    expect(mathHtml).not.toContain('<em>');

    const listHtml = renderMd('* First *item*\n* Second **item**');
    expect(listHtml).toContain('<ul>');
    expect(listHtml).toContain('<li>First <em>item</em></li>');
    expect(listHtml).toContain('<li>Second <strong>item</strong></li>');
  });

  it('escapes raw HTML without dangerouslySetInnerHTML', () => {
    const html = renderMd('<script>alert("xss")</script> *safe*');
    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;script&gt;');
    expect(html).toContain('<em>safe</em>');
  });
});
