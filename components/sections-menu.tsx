'use client';

import { useRef, type RefObject } from 'react';
import { useOutsidePress } from '@/lib/use-outside-press';
import { SECTIONS, type SectionId, type ViewState } from '@/lib/view-state';

const LABELS: Record<SectionId, string> = { chains: 'Chains', tokens: 'Tokens', positions: 'Positions' };

function CheckGlyph() {
  return (
    <svg width="10" height="10" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="square" strokeLinejoin="miter" aria-hidden="true">
      <path d="M2.25 6.25 4.75 8.75 9.75 3.25" />
    </svg>
  );
}

function ChevronDownIcon() {
  return (
    <svg width="10" height="10" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
      <path d="M3 4.5 6 7.5l3-3" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function SectionsMenu({
  view,
  onViewChange,
  open,
  onOpenChange,
  buttonRef,
  counts,
}: {
  view: ViewState;
  onViewChange: (next: ViewState) => void;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  buttonRef: RefObject<HTMLButtonElement | null>;
  counts?: Partial<Record<SectionId, number>>;
}) {
  const menu = useRef<HTMLDivElement>(null);
  useOutsidePress(menu, open, () => onOpenChange(false));

  const shownCount = SECTIONS.length - view.hidden.length;
  const toggle = (id: SectionId, checked: boolean) =>
    onViewChange({ ...view, hidden: checked ? view.hidden.filter((h) => h !== id) : [...view.hidden, id] });

  return (
    <div className="menu" ref={menu}>
      <button
        ref={buttonRef}
        type="button"
        className="text-btn sections-trigger"
        aria-haspopup="true"
        aria-expanded={open}
        onClick={() => onOpenChange(!open)}
      >
        <span className="sections-btn-label">Sections</span>
        <ChevronDownIcon />
      </button>
      {open && (
        <div
          className="popover sections-popover"
          role="group"
          aria-label="Sections shown on this page"
          data-testid="sections-popover"
        >
          <div className="sections-menu-band">
            {SECTIONS.map((id) => {
              const checked = !view.hidden.includes(id);
              const disabled = checked && shownCount === 1;
              const count = counts?.[id];
              return (
                <label key={id} className="sections-menu-row" data-disabled={disabled ? 'true' : undefined}>
                  <input
                    type="checkbox"
                    className="sections-menu-input"
                    checked={checked}
                    disabled={disabled}
                    onChange={(e) => toggle(id, e.target.checked)}
                  />
                  <span className="sections-menu-left">
                    <span className="sections-menu-check" data-checked={checked ? 'true' : 'false'} aria-hidden="true">
                      {checked && <CheckGlyph />}
                    </span>
                    <span className="sections-menu-label">{LABELS[id]}</span>
                  </span>
                  {typeof count === 'number' && <span className="sections-menu-count">{count}</span>}
                </label>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
