'use client';

import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import {
  buildLensQueryString,
  isValidLensAddress,
  normalizeLensToken,
} from '@/lib/portfolio-pages/lens-url';

export function AddressLensForm({
  slug,
  requiresCompare,
  prominent = false,
  preserveTokens,
  initialError,
}: {
  slug: string;
  requiresCompare: boolean;
  prominent?: boolean;
  preserveTokens: readonly string[];
  initialError?: string | null;
}) {
  const router = useRouter();
  const [firstInput, setFirstInput] = useState('');
  const [secondInput, setSecondInput] = useState('');
  const [localError, setLocalError] = useState<string | null>(null);

  const navigateWith = (addresses: string[], vs?: string | null) => {
    const qs = buildLensQueryString({
      addresses,
      vs: vs ?? null,
      tokens: preserveTokens,
    });
    router.push(`/folio/${encodeURIComponent(slug)}${qs}`);
  };

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    setLocalError(null);
    const a = firstInput.trim();
    if (!a) {
      setLocalError('Enter an 0x address or .eth ENS name.');
      return;
    }
    const partsA = a
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    for (const part of partsA) {
      if (!isValidLensAddress(part)) {
        setLocalError(`Invalid address or ENS "${part.slice(0, 28)}".`);
        return;
      }
    }

    if (requiresCompare) {
      const b = secondInput.trim();
      if (!b) {
        setLocalError('Enter a second address or ENS to compare.');
        return;
      }
      if (!isValidLensAddress(b)) {
        setLocalError(`Invalid comparison address "${b.slice(0, 28)}".`);
        return;
      }
      navigateWith([partsA[0]], b);
      return;
    }

    navigateWith(partsA);
  };

  const activeError = localError ?? initialError ?? null;

  return (
    <div
      className={prominent ? 'pb-lens-hero-wrap' : 'pb-lens-inline-wrap'}
      data-testid={prominent ? 'folio-template-prompt' : 'folio-lens-bar'}
    >
      <form
        className={
          prominent
            ? `pb-lens-form pb-lens-form-hero${requiresCompare ? ' pb-lens-form-compare' : ''}`
            : `pb-lens-form pb-lens-form-quiet${requiresCompare ? ' pb-lens-form-compare' : ''}`
        }
        onSubmit={handleSubmit}
        noValidate
      >
        <input
          type="text"
          className="pb-lens-input"
          value={firstInput}
          onChange={(e) => {
            setFirstInput(e.target.value);
            if (localError) setLocalError(null);
          }}
          placeholder={
            requiresCompare
              ? prominent
                ? 'First 0x address or ENS'
                : 'Address A or ENS…'
              : prominent
                ? 'Enter any 0x address or ENS to run this Folio'
                : 'Try any address or ENS…'
          }
          aria-label={requiresCompare ? 'First wallet address or ENS' : 'Try any address or ENS'}
          spellCheck={false}
          autoComplete="off"
          data-testid="folio-lens-input"
        />
        {requiresCompare && (
          <>
            <span className="pb-lens-vs-sep" aria-hidden="true">
              vs
            </span>
            <input
              type="text"
              className="pb-lens-input"
              value={secondInput}
              onChange={(e) => {
                setSecondInput(e.target.value);
                if (localError) setLocalError(null);
              }}
              placeholder={prominent ? 'Second 0x address or ENS' : 'Address B or ENS…'}
              aria-label="Second wallet address or ENS"
              spellCheck={false}
              autoComplete="off"
              data-testid="folio-lens-vs-input"
            />
          </>
        )}
        <button
          type="submit"
          className={prominent ? 'pb-lens-submit pb-lens-submit-primary' : 'pb-lens-submit'}
          aria-label={requiresCompare ? 'Compare wallets' : 'Run Folio with address'}
          data-testid="folio-lens-submit"
        >
          {prominent ? (requiresCompare ? 'Compare →' : 'Run →') : '→'}
        </button>
      </form>

      {prominent && (
        <div className="pb-lens-quick-row">
          <span className="pb-lens-quick-muted">or try</span>
          {requiresCompare ? (
            <button
              type="button"
              className="pb-lens-quick-btn"
              data-testid="folio-try-vitalik"
              onClick={() => navigateWith(['vitalik.eth'], 'griff.eth')}
            >
              vitalik.eth vs griff.eth
            </button>
          ) : (
            <button
              type="button"
              className="pb-lens-quick-btn"
              data-testid="folio-try-vitalik"
              onClick={() => navigateWith(['vitalik.eth'])}
            >
              vitalik.eth
            </button>
          )}
        </div>
      )}

      {activeError && (
        <p className="pb-lens-error" role="alert" data-testid="folio-lens-error">
          {activeError}
        </p>
      )}
    </div>
  );
}

export function TokenLensForm({
  slug,
  initialError,
}: {
  slug: string;
  initialError?: string | null;
}) {
  const router = useRouter();
  const [tokenInput, setTokenInput] = useState('');
  const [localError, setLocalError] = useState<string | null>(null);

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    setLocalError(null);
    const rawParts = tokenInput
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    if (rawParts.length === 0) {
      setLocalError('Enter a token symbol (e.g. SOL, BTC).');
      return;
    }
    const cleanTokens: string[] = [];
    for (const part of rawParts) {
      const normalized = normalizeLensToken(part);
      if (!normalized) {
        setLocalError(`Invalid token symbol "${part.slice(0, 16)}".`);
        return;
      }
      cleanTokens.push(normalized);
    }
    const qs = buildLensQueryString({ tokens: cleanTokens });
    router.push(`/folio/${encodeURIComponent(slug)}${qs}`);
  };

  const activeError = localError ?? initialError ?? null;

  return (
    <div className="pb-lens-inline-wrap" data-testid="folio-token-lens-bar">
      <form className="pb-lens-form pb-lens-form-quiet" onSubmit={handleSubmit} noValidate>
        <input
          type="text"
          className="pb-lens-input"
          value={tokenInput}
          onChange={(e) => {
            setTokenInput(e.target.value);
            if (localError) setLocalError(null);
          }}
          placeholder="Switch token (e.g. SOL, BTC)…"
          aria-label="Switch token symbol"
          spellCheck={false}
          autoComplete="off"
          data-testid="folio-token-lens-input"
        />
        <button
          type="submit"
          className="pb-lens-submit"
          aria-label="Switch token"
          data-testid="folio-token-lens-submit"
        >
          →
        </button>
      </form>
      {activeError && (
        <p className="pb-lens-error" role="alert" data-testid="folio-lens-error">
          {activeError}
        </p>
      )}
    </div>
  );
}
