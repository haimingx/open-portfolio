import { describe, expect, it } from 'vitest';
import { folioEditPath, resolveFolioRowClick } from './folio-locate';

describe('Scheme A Folio dual-entry click resolution', () => {
  it('switches edited Folio in-place when already on /folio/[slug]/edit', () => {
    expect(
      resolveFolioRowClick({
        page: { id: 'p1', slug: 'abc123def456', sourceSessionId: 'sess-1' },
        isStudioRoute: true,
        activeSessionId: 'sess-1',
      }),
    ).toEqual({ kind: 'navigate-in-place', slug: 'abc123def456' });
  });

  it('locates Folio card in-place without switching sessions when sourceSessionId matches activeSessionId', () => {
    expect(
      resolveFolioRowClick({
        page: { id: 'p1', slug: 'abc123def456', sourceSessionId: 'sess-1' },
        isStudioRoute: false,
        activeSessionId: 'sess-1',
      }),
    ).toEqual({ kind: 'locate-same-session', pageId: 'p1', slug: 'abc123def456' });
  });

  it('switches session and defers locate when sourceSessionId differs from activeSessionId', () => {
    expect(
      resolveFolioRowClick({
        page: { id: 'p2', slug: 'xyz987uvw654', sourceSessionId: 'sess-2' },
        isStudioRoute: false,
        activeSessionId: 'sess-1',
      }),
    ).toEqual({
      kind: 'switch-and-locate',
      pageId: 'p2',
      slug: 'xyz987uvw654',
      sessionId: 'sess-2',
    });

    expect(
      resolveFolioRowClick({
        page: { id: 'p2', slug: 'xyz987uvw654', sourceSessionId: 'sess-2' },
        isStudioRoute: false,
        activeSessionId: null,
      }),
    ).toEqual({
      kind: 'switch-and-locate',
      pageId: 'p2',
      slug: 'xyz987uvw654',
      sessionId: 'sess-2',
    });
  });

  it('falls back cleanly to opening /folio/[slug]/edit in a new tab when sourceSessionId is absent', () => {
    expect(
      resolveFolioRowClick({
        page: { id: 'p3', slug: 'cloned000001', sourceSessionId: null },
        isStudioRoute: false,
        activeSessionId: 'sess-1',
      }),
    ).toEqual({ kind: 'open-new-tab', slug: 'cloned000001' });

    expect(
      resolveFolioRowClick({
        page: { id: 'p4', slug: 'cloned000002', sourceSessionId: '   ' },
        isStudioRoute: false,
        activeSessionId: 'sess-1',
      }),
    ).toEqual({ kind: 'open-new-tab', slug: 'cloned000002' });

    expect(folioEditPath('abc123')).toBe('/folio/abc123/edit');
  });
});
