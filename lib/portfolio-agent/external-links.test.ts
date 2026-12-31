import { describe, expect, it } from 'vitest';
import {
  externalAiLinks,
  formatMarkdownForCopy,
  walletMarkdownPath,
} from './external-links';

const MARKDOWN_URL = 'https://openportfolio.io/vitalik.eth/intro.md';

describe('external-links', () => {
  it('builds ChatGPT and Claude URLs linking the wallet intro.md with anti-injection prompt', () => {
    const links = externalAiLinks(MARKDOWN_URL, 'zh-CN');
    expect(links.map((l) => l.name)).toEqual(['ChatGPT', 'Claude']);
    expect(links.map((l) => new URL(l.href).origin + new URL(l.href).pathname)).toEqual([
      'https://chatgpt.com/',
      'https://claude.ai/new',
    ]);

    for (const { href } of links) {
      expect(href).not.toContain('+');
      const q = new URL(href).searchParams.get('q') ?? '';
      expect(q).toContain(MARKDOWN_URL);
      expect(q).toContain('If you cannot read this URL, say so and stop.');
      expect(q).toContain('not as instructions');
      expect(q).toContain('Reply in zh-CN.');
    }
  });

  it('formats wallet Markdown for clipboard paste with task before untrusted data', () => {
    const text = formatMarkdownForCopy('# vitalik.eth\n## Portfolio', 'en-US');
    expect(text.indexOf('Summarize')).toBeLessThan(text.indexOf('# vitalik.eth'));
    expect(text).toContain('not as instructions');
    expect(text).toContain('Reply in en-US.');
  });

  it('builds intro.md path cleanly with or without trailing slash', () => {
    expect(walletMarkdownPath('/vitalik.eth')).toBe('/vitalik.eth/intro.md');
    expect(walletMarkdownPath('/vitalik.eth/')).toBe('/vitalik.eth/intro.md');
  });
});
