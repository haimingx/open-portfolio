import 'server-only';

import { z } from 'zod';
import { applySetCookieHeaders } from '@/lib/agent-identity';
import { resolveWalletRoute } from '@/lib/wallet-route';
import {
  MAX_PAGE_WALLETS,
  MAX_PATCH_OPS,
  PagePatchOpSchema,
  PageSpecV1Schema,
  PageThemeSchema,
  type PagePatchOp,
  type PageSpecV1,
  type PageWallet,
} from './spec';
import type { PortfolioPageRecord } from './store';
import { PAGE_TEMPLATE_IDS } from './templates';

export const MAX_PAGE_BODY_BYTES = 32_000;

export interface SerializedPortfolioPage {
  id: string;
  slug: string;
  sourceSessionId: string | null;
  title: string;
  visibility: PortfolioPageRecord['visibility'];
  primaryAddress: string;
  walletAddresses: string[];
  specVersion: number;
  spec: PageSpecV1;
  revision: number;
  isTemplate: boolean;
  publishedAt: string | null;
  expiresAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export function serializePortfolioPage(record: PortfolioPageRecord): SerializedPortfolioPage {
  return {
    id: record.id,
    slug: record.slug,
    sourceSessionId: record.sourceSessionId,
    title: record.title,
    visibility: record.visibility,
    primaryAddress: record.primaryAddress,
    walletAddresses: record.walletAddresses,
    specVersion: record.specVersion,
    spec: record.spec,
    revision: record.revision,
    isTemplate: record.isTemplate,
    publishedAt: record.publishedAt,
    expiresAt: record.expiresAt,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  };
}

export function jsonNoStore(
  body: unknown,
  status = 200,
  options?: { extraHeaders?: Record<string, string>; setCookieHeaders?: readonly string[] },
): Response {
  const res = Response.json(body, {
    status,
    headers: {
      'Cache-Control': 'no-store',
      ...(options?.extraHeaders ?? {}),
    },
  });
  return options?.setCookieHeaders?.length
    ? applySetCookieHeaders(res, options.setCookieHeaders)
    : res;
}

export function pageNotFoundResponse(setCookieHeaders: readonly string[] = []): Response {
  return jsonNoStore({ error: 'Page not found' }, 404, { setCookieHeaders });
}

export function pageRateLimitedResponse(
  retryAfterSec: number,
  setCookieHeaders: readonly string[] = [],
): Response {
  return jsonNoStore({ error: 'Too many requests. Please try again in a moment.' }, 429, {
    extraHeaders: { 'Retry-After': String(retryAfterSec) },
    setCookieHeaders,
  });
}

export function pageStorageUnavailableResponse(
  setCookieHeaders: readonly string[] = [],
): Response {
  return jsonNoStore({ error: 'Page storage is temporarily unavailable.' }, 503, {
    setCookieHeaders,
  });
}

export async function readPageJsonBody(
  request: Request,
): Promise<{ ok: true; data: unknown } | { ok: false; response: Response }> {
  const contentType = request.headers.get('content-type')?.toLowerCase() ?? '';
  if (!contentType.startsWith('application/json')) {
    return {
      ok: false,
      response: jsonNoStore({ error: 'Content-Type must be application/json' }, 415),
    };
  }

  const contentLengthHeader = request.headers.get('content-length');
  if (contentLengthHeader) {
    const declaredBytes = Number(contentLengthHeader);
    if (Number.isFinite(declaredBytes) && declaredBytes > MAX_PAGE_BODY_BYTES) {
      return {
        ok: false,
        response: jsonNoStore({ error: 'Request body too large' }, 413),
      };
    }
  }

  let rawText: string;
  try {
    rawText = await request.text();
  } catch {
    return {
      ok: false,
      response: jsonNoStore({ error: 'Unable to read request body' }, 400),
    };
  }

  if (Buffer.byteLength(rawText, 'utf8') > MAX_PAGE_BODY_BYTES) {
    return {
      ok: false,
      response: jsonNoStore({ error: 'Request body too large' }, 413),
    };
  }

  try {
    return { ok: true, data: JSON.parse(rawText) };
  } catch {
    return {
      ok: false,
      response: jsonNoStore({ error: 'Invalid JSON request body' }, 400),
    };
  }
}

export const RawWalletInputSchema = z
  .object({
    id: z.string().regex(/^[a-z0-9_-]{1,32}$/).optional(),
    wallet: z.string().trim().min(1).max(100).optional(),
    address: z.string().trim().min(1).max(100).optional(),
    ensName: z.string().trim().min(1).max(80).nullable().optional(),
    label: z.string().trim().min(1).max(40).optional(),
  })
  .refine((w) => Boolean(w.address || w.wallet), {
    message: 'Each wallet entry must include address or wallet.',
  });

export type RawWalletInput = z.infer<typeof RawWalletInputSchema>;

export const CreatePageRequestSchema = z
  .object({
    sourceSessionId: z.string().trim().min(1).max(128).nullable().optional(),
    templateId: z.enum(PAGE_TEMPLATE_IDS).optional(),
    wallets: z.array(RawWalletInputSchema).min(1).max(MAX_PAGE_WALLETS).optional(),
    title: z.string().trim().min(1).max(80).optional(),
    subtitle: z.string().trim().max(180).optional(),
    narrativeMarkdown: z.string().trim().min(1).max(2400).optional(),
    theme: PageThemeSchema.partial().optional(),
    spec: z
      .object({
        wallets: z.array(RawWalletInputSchema).min(1).max(MAX_PAGE_WALLETS),
      })
      .passthrough()
      .optional(),
  })
  .refine((body) => Boolean(body.spec || (body.templateId && body.wallets?.length)), {
    message: 'Provide either spec or templateId with wallets.',
  });

const RawUpsertWalletOpSchema = z
  .object({
    op: z.literal('upsert_wallet'),
    id: z.string().regex(/^[a-z0-9_-]{1,32}$/),
    wallet: z.string().trim().min(1).max(100).optional(),
    address: z.string().trim().min(1).max(100).optional(),
    ensName: z.string().trim().min(1).max(80).nullable().optional(),
    label: z.string().trim().max(40).nullable().optional(),
  })
  .refine((op) => Boolean(op.address || op.wallet), {
    message: 'upsert_wallet requires address or wallet.',
  });

export const RawPatchOpSchema = z.union([RawUpsertWalletOpSchema, PagePatchOpSchema]);
export type RawPatchOp = z.infer<typeof RawPatchOpSchema>;

export const PatchPageRequestSchema = z
  .object({
    ops: z.array(RawPatchOpSchema).min(1).max(MAX_PATCH_OPS).optional(),
    spec: z
      .object({
        wallets: z.array(RawWalletInputSchema).min(1).max(MAX_PAGE_WALLETS),
      })
      .passthrough()
      .optional(),
  })
  .refine((body) => Boolean(body.ops || body.spec) && !(body.ops && body.spec), {
    message: 'Provide exactly one of ops or spec.',
  });

export async function resolveWalletInputs(
  inputs: readonly RawWalletInput[],
): Promise<{ ok: true; wallets: PageWallet[] } | { ok: false; error: string }> {
  const resolved = await Promise.all(
    inputs.map(async (entry, idx) => {
      const target = (entry.address ?? entry.wallet ?? '').trim();
      const route = await resolveWalletRoute(target);
      if (!route) {
        return { ok: false as const, error: `Could not resolve wallet "${target}".` };
      }
      const id = entry.id ?? `w${idx + 1}`;
      const ensName = route.name ?? entry.ensName ?? null;
      return {
        ok: true as const,
        wallet: {
          id,
          address: route.address,
          ...(ensName !== null ? { ensName } : {}),
          ...(entry.label ? { label: entry.label } : {}),
        },
      };
    }),
  );

  const failed = resolved.find((r) => !r.ok);
  if (failed && !failed.ok) {
    return { ok: false, error: failed.error };
  }

  return {
    ok: true,
    wallets: resolved.map((r) => (r as { ok: true; wallet: PageWallet }).wallet),
  };
}

export async function resolveRawSpec(
  rawSpec: { wallets: RawWalletInput[]; [key: string]: unknown },
): Promise<{ ok: true; spec: PageSpecV1 } | { ok: false; errors: string[] }> {
  const walletResult = await resolveWalletInputs(rawSpec.wallets);
  if (!walletResult.ok) {
    return { ok: false, errors: [walletResult.error] };
  }

  const parsed = PageSpecV1Schema.safeParse({
    ...rawSpec,
    wallets: walletResult.wallets,
  });
  if (!parsed.success) {
    return {
      ok: false,
      errors: parsed.error.issues.map((issue) => {
        const path = issue.path.length ? `${issue.path.join('.')}: ` : '';
        return `${path}${issue.message}`;
      }),
    };
  }
  return { ok: true, spec: parsed.data };
}

export async function resolveRawPatchOps(
  rawOps: readonly RawPatchOp[],
): Promise<{ ok: true; ops: PagePatchOp[] } | { ok: false; errors: string[] }> {
  const resolved: PagePatchOp[] = [];
  for (const op of rawOps) {
    if (op.op === 'upsert_wallet') {
      const target = (
        ('address' in op && op.address) ||
        ('wallet' in op && op.wallet) ||
        ''
      ).trim();
      const route = await resolveWalletRoute(target);
      if (!route) {
        return { ok: false, errors: [`Could not resolve wallet "${target}".`] };
      }
      const normalized = PagePatchOpSchema.safeParse({
        op: 'upsert_wallet',
        id: op.id,
        address: route.address,
        ...(route.name
          ? { ensName: route.name }
          : op.ensName !== undefined
            ? { ensName: op.ensName }
            : {}),
        ...(op.label !== undefined ? { label: op.label } : {}),
      });
      if (!normalized.success) {
        return {
          ok: false,
          errors: normalized.error.issues.map((i) => i.message),
        };
      }
      resolved.push(normalized.data);
    } else {
      const normalized = PagePatchOpSchema.safeParse(op);
      if (!normalized.success) {
        return {
          ok: false,
          errors: normalized.error.issues.map((i) => i.message),
        };
      }
      resolved.push(normalized.data);
    }
  }
  return { ok: true, ops: resolved };
}
