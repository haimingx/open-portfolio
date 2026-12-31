'use client';

import { usePathname } from 'next/navigation';
import { useEffect, useRef, useState, type RefObject } from 'react';
import {
  externalAiLinks,
  formatMarkdownForCopy,
  walletMarkdownPath,
} from '@/lib/portfolio-agent/external-links';
import { useCopied } from '@/lib/use-copied';
import { useOutsidePress } from '@/lib/use-outside-press';
import { useOptionalPageController } from './agent/page-controller';
import { CheckIcon, ClaudeIcon, CopyIcon, OpenAiIcon, SparklesIcon } from './icons';

const EXTERNAL_ICONS: Record<string, typeof OpenAiIcon> = {
  ChatGPT: OpenAiIcon,
  Claude: ClaudeIcon,
};

function ChevronDownIcon() {
  return (
    <svg width="10" height="10" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
      <path d="M3 4.5 6 7.5l3-3" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function AskAiDropdown({
  agentEnabled,
  onClose,
  onOpenAssistant,
}: {
  agentEnabled: boolean;
  onClose: () => void;
  onOpenAssistant: () => void;
}) {
  const controller = useOptionalPageController();
  const pathname = usePathname();
  const [copied, markCopied] = useCopied();
  const [copying, setCopying] = useState(false);
  const [failed, setFailed] = useState(false);

  const isWalletPage = controller?.pageContext.pageType === 'wallet';
  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  const introPath = walletMarkdownPath(pathname);
  const markdownUrl = `${origin}${introPath}`;
  const language = typeof navigator !== 'undefined' ? navigator.language : undefined;
  const links = isWalletPage ? externalAiLinks(markdownUrl, language) : [];

  const copyMarkdown = async () => {
    setCopying(true);
    setFailed(false);
    try {
      if (isWalletPage) {
        await navigator.clipboard.write([
          new ClipboardItem({
            'text/plain': fetch(markdownUrl).then(async (res) => {
              if (!res.ok) throw new Error(`markdown returned ${res.status}`);
              return new Blob([formatMarkdownForCopy(await res.text(), language)], {
                type: 'text/plain',
              });
            }),
          }),
        ]);
      } else {
        const ctx = controller?.pageContext;
        const labelA = ctx?.wallet?.label || ctx?.wallet?.address || 'Wallet A';
        const labelB = ctx?.compareWallet?.label || ctx?.compareWallet?.address || 'Wallet B';
        const summary = `Compare ${labelA} vs ${labelB} on Open Portfolio: ${origin}${pathname}`;
        await navigator.clipboard.writeText(summary);
      }
      markCopied();
    } catch {
      setFailed(true);
    } finally {
      setCopying(false);
    }
  };

  return (
    <div
      className="popover ask-menu-popover"
      role="menu"
      aria-label="Ask options"
      data-testid="ask-ai-dropdown"
    >
      {/* Band 1: Primary built-in action — shown only when the built-in Assistant is configured */}
      {agentEnabled && (
        <button
          type="button"
          role="menuitem"
          className="ask-menu-primary"
          onClick={() => {
            onClose();
            onOpenAssistant();
          }}
        >
          <span className="ask-menu-label">
            <SparklesIcon size={15} />
            <span>Open Assistant</span>
          </span>
          <span className="ask-menu-kbd">⌘K</span>
        </button>
      )}

      {/* Band 2: Portable context & external handoff — pure action rows, zero section heading */}
      <div className="ask-menu-band">
        <button
          type="button"
          role="menuitem"
          className="ask-menu-item"
          aria-busy={copying}
          disabled={copying}
          onClick={copyMarkdown}
        >
          <span className="ask-menu-label">
            {copied ? <CheckIcon /> : <CopyIcon />}
            <span>{copied ? 'Copied' : isWalletPage ? 'Copy Markdown' : 'Copy summary'}</span>
          </span>
        </button>

        {isWalletPage &&
          links.map(({ name, href }) => {
            const BrandIcon = EXTERNAL_ICONS[name];
            return (
              <a
                key={name}
                role="menuitem"
                className="ask-menu-item"
                href={href}
                target="_blank"
                rel="noopener noreferrer"
                onClick={onClose}
              >
                <span className="ask-menu-label">
                  {BrandIcon && <BrandIcon />}
                  <span>Open in {name}</span>
                </span>
                <span className="ask-menu-arrow" aria-hidden="true">↗</span>
              </a>
            );
          })}
      </div>

      <span className="sr-status" role="status">
        {copied ? 'Copied' : ''}
      </span>
      {failed && <p className="ask-menu-error" role="status">Couldn’t copy. Try again in a minute.</p>}
    </div>
  );
}

export function AskAiMenu({
  menuOpen: controlledMenuOpen,
  onMenuOpenChange,
  menuButtonRef,
  onActivate,
}: {
  menuOpen?: boolean;
  onMenuOpenChange?: (open: boolean) => void;
  menuButtonRef?: RefObject<HTMLButtonElement | null>;
  onActivate?: () => void;
}) {
  const controller = useOptionalPageController();
  const [localMenuOpen, setLocalMenuOpen] = useState(false);
  const localMenuBtnRef = useRef<HTMLButtonElement>(null);
  const menuOpen = controlledMenuOpen ?? localMenuOpen;
  const setMenuOpen = (next: boolean) => {
    if (onMenuOpenChange) onMenuOpenChange(next);
    else setLocalMenuOpen(next);
  };

  const containerRef = useRef<HTMLDivElement>(null);
  useOutsidePress(containerRef, menuOpen, () => setMenuOpen(false));

  // Uncontrolled mode (e.g. CompareShell): close dropdown cleanly on Escape before Assistant panel.
  useEffect(() => {
    if (onMenuOpenChange || !menuOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopImmediatePropagation();
      setLocalMenuOpen(false);
      localMenuBtnRef.current?.focus();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onMenuOpenChange, menuOpen]);

  const agentEnabled = controller?.agentEnabled ?? false;
  const isDrawerOpen = agentEnabled && (controller?.isOpen ?? false);
  const isStreamingInBackground =
    agentEnabled && !isDrawerOpen && Boolean(controller?.isStreaming);

  return (
    <div className="menu ask-ai-split" ref={containerRef}>
      <button
        ref={controller?.registerAskButton}
        type="button"
        className="text-btn ask-ai-primary"
        data-testid="ask-ai-trigger"
        aria-haspopup={agentEnabled ? undefined : 'menu'}
        aria-expanded={agentEnabled ? isDrawerOpen : menuOpen}
        title={isStreamingInBackground ? 'Assistant is responding' : undefined}
        onClick={() => {
          if (agentEnabled) {
            setMenuOpen(false);
            onActivate?.();
            controller?.toggleAgent();
          } else {
            setMenuOpen(!menuOpen);
          }
        }}
      >
        <span>Ask</span>
        {isStreamingInBackground && (
          <span
            className="ask-ai-streaming-dot"
            data-testid="ask-ai-streaming-dot"
            aria-hidden="true"
          />
        )}
      </button>
      <span className="sr-status" role="status">
        {isStreamingInBackground ? 'Assistant is responding' : ''}
      </span>
      <button
        ref={menuButtonRef ?? localMenuBtnRef}
        type="button"
        className="ask-ai-caret"
        data-testid="ask-ai-menu-trigger"
        aria-label="More Ask options"
        aria-haspopup="menu"
        aria-expanded={menuOpen}
        onClick={() => setMenuOpen(!menuOpen)}
      >
        <ChevronDownIcon />
      </button>
      {menuOpen && (
        <AskAiDropdown
          agentEnabled={agentEnabled}
          onClose={() => setMenuOpen(false)}
          onOpenAssistant={() => {
            onActivate?.();
            controller?.openAgent();
          }}
        />
      )}
    </div>
  );
}
