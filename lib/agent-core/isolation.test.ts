import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const AGENT_CORE_DIR = resolve(fileURLToPath(new URL('.', import.meta.url)));
const CLIENT_DIR = join(AGENT_CORE_DIR, 'client');

function listSourceFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      results.push(...listSourceFiles(full));
    } else if (/\.(ts|tsx)$/.test(entry) && !entry.endsWith('.test.ts') && !entry.endsWith('.test.tsx')) {
      results.push(full);
    }
  }
  return results;
}

function extractImportSpecifiers(source: string): string[] {
  const specifiers: string[] = [];
  const pattern = /\b(?:import|export)\s+(?:type\s+)?(?:[\s\S]*?\s+from\s+)?['"]([^'"]+)['"]/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(source)) !== null) {
    specifiers.push(match[1]);
  }
  return specifiers;
}

const ALLOWED_EXTERNAL_PREFIXES = [
  'ai',
  '@ai-sdk/',
  'drizzle-orm',
  'zod',
  'react',
  'node:',
  'server-only',
];

const FORBIDDEN_CLIENT_SPECIFIERS = [
  'server-only',
  'drizzle-orm',
  'node:',
  'crypto',
  'fs',
  'path',
  '../runtime',
  '../anon-cookie',
  '../model-registry',
  '../tool-registry',
  '../session-store',
  '../drizzle-session-store',
];

describe('lib/agent-core isolation guarantees', () => {
  it('never imports any host repository business modules', () => {
    const files = listSourceFiles(AGENT_CORE_DIR);
    expect(files.length).toBeGreaterThan(0);

    for (const file of files) {
      const content = readFileSync(file, 'utf8');
      const imports = extractImportSpecifiers(content);
      const relFile = relative(AGENT_CORE_DIR, file);

      for (const spec of imports) {
        if (spec.startsWith('.')) {
          const target = resolve(file, '..', spec);
          const relTarget = relative(AGENT_CORE_DIR, target);
          expect(
            relTarget.startsWith('..'),
            `${relFile} imports "${spec}" which escapes lib/agent-core/`,
          ).toBe(false);
        } else {
          expect(
            spec.startsWith('@/'),
            `${relFile} uses repo path alias "${spec}" which couples to host project`,
          ).toBe(false);
          const allowed = ALLOWED_EXTERNAL_PREFIXES.some(
            (prefix) => spec === prefix || spec.startsWith(prefix),
          );
          expect(
            allowed,
            `${relFile} imports unexpected dependency "${spec}"`,
          ).toBe(true);
        }
      }
    }
  });

  it('keeps client/ completely free of server-only and Node runtime modules', () => {
    const clientFiles = listSourceFiles(CLIENT_DIR);
    expect(clientFiles.length).toBeGreaterThan(0);

    for (const file of clientFiles) {
      const content = readFileSync(file, 'utf8');
      const imports = extractImportSpecifiers(content);
      const relFile = relative(AGENT_CORE_DIR, file);

      for (const spec of imports) {
        const forbidden = FORBIDDEN_CLIENT_SPECIFIERS.some(
          (bad) => spec === bad || spec.startsWith(bad),
        );
        expect(
          forbidden,
          `Client module ${relFile} must not import server/Node module "${spec}"`,
        ).toBe(false);
      }
    }
  });
});
