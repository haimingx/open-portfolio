'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  useEffect,
  useRef,
  useState,
  useTransition,
  type FormEvent,
  type ReactNode,
} from 'react';
import { walletSegment } from '@/lib/address';
import { Brand } from './brand';
import { ThemeToggle } from './theme-toggle';

export interface StatusPageProps {
  eyebrow: string;
  title: string;
  description: string;
  onRetry?: () => void;
  retryLabel?: string;
  primaryHref?: string;
  primaryLabel?: string;
  showAddressLookup?: boolean;
  prefillFromPath?: boolean;
  showChatLink?: boolean;
  footerNote?: ReactNode;
}

/**
 * Unified Swiss architectural system status page for error boundaries, 404s,
 * and rate-limit responses. Inherits host Brand, ThemeToggle, and Strata tokens
 * so Dark and Light visitors never drop onto an unbranded blank void.
 */
export function StatusPage({
  eyebrow,
  title,
  description,
  onRetry,
  retryLabel = 'Try again',
  primaryHref = '/',
  primaryLabel = 'Back to Home',
  showAddressLookup = false,
  prefillFromPath = false,
  showChatLink = true,
  footerNote,
}: StatusPageProps) {
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);
  const [invalid, setInvalid] = useState(false);
  const [pending, startTransition] = useTransition();

  useEffect(() => {
    if (!prefillFromPath || !inputRef.current) return;
    const raw = window.location.pathname.slice(1);
    if (!raw) return;
    try {
      inputRef.current.value = decodeURIComponent(raw);
    } catch {
      inputRef.current.value = raw;
    }
  }, [prefillFromPath]);

  const handleLookupSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const raw = (inputRef.current?.value ?? '').trim();
    const segment = walletSegment(raw);
    if (!segment) {
      setInvalid(true);
      inputRef.current?.focus();
      return;
    }
    setInvalid(false);
    startTransition(() => {
      router.push(`/${segment}`);
    });
  };

  return (
    <div className="status-page" data-testid="status-page">
      <header className="top status-top">
        <Brand />
        <div className="tools">
          {showChatLink && (
            <Link href="/chat" className="text-btn status-top-link">
              Chat
            </Link>
          )}
          <ThemeToggle />
        </div>
      </header>

      <main className="status-main">
        <section className="status-card" aria-labelledby="status-page-title">
          <span className="status-accent" aria-hidden="true" />
          <p className="status-eyebrow">{eyebrow}</p>
          <h1 id="status-page-title" className="status-title">
            {title}
          </h1>
          <p className="status-desc">{description}</p>

          <div className="status-actions">
            {onRetry ? (
              <>
                <button
                  type="button"
                  className="status-btn status-btn-primary"
                  onClick={onRetry}
                >
                  {retryLabel}
                </button>
                <Link href="/" className="status-btn status-btn-secondary">
                  Go home
                </Link>
                {showChatLink && (
                  <Link href="/chat" className="status-btn status-btn-secondary">
                    Open Chat
                  </Link>
                )}
              </>
            ) : (
              <>
                <Link href={primaryHref} className="status-btn status-btn-primary">
                  {primaryLabel}
                </Link>
                {primaryHref !== '/' && (
                  <Link href="/" className="status-btn status-btn-secondary">
                    Go home
                  </Link>
                )}
                {showChatLink && primaryHref !== '/chat' && (
                  <Link href="/chat" className="status-btn status-btn-secondary">
                    Open Chat
                  </Link>
                )}
              </>
            )}
          </div>

          {showAddressLookup && (
            <form
              className="status-lookup"
              onSubmit={handleLookupSubmit}
              noValidate
              data-testid="status-address-lookup"
            >
              <label htmlFor="status-lookup-input" className="sr-status">
                Check another 0x address or ENS
              </label>
              <div className="status-lookup-field">
                <input
                  ref={inputRef}
                  id="status-lookup-input"
                  type="text"
                  className="status-lookup-input"
                  placeholder="Check another 0x address or ENS…"
                  spellCheck={false}
                  autoComplete="off"
                  aria-invalid={invalid || undefined}
                  aria-describedby={invalid ? 'status-lookup-error' : undefined}
                  onChange={() => invalid && setInvalid(false)}
                />
                <button
                  type="submit"
                  className="status-lookup-submit"
                  aria-label="Inspect wallet"
                  disabled={pending}
                >
                  →
                </button>
              </div>
              {invalid && (
                <p
                  id="status-lookup-error"
                  className="status-lookup-error"
                  role="alert"
                >
                  Enter a valid 0x address or ENS name such as vitalik.eth.
                </p>
              )}
            </form>
          )}

          {footerNote && <p className="status-footer-note">{footerNote}</p>}
        </section>
      </main>
    </div>
  );
}
