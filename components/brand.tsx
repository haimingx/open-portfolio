import Link from 'next/link';

// compact gives up the visible name on the narrowest phones, where a top bar with actions cannot fit it on one row.
export function Brand({
  compact = false,
  onClick,
  ariaLabel,
  title,
}: {
  compact?: boolean;
  onClick?: () => void;
  ariaLabel?: string;
  title?: string;
}) {
  const cls = `mark${compact ? ' compact' : ''}`;
  const inner = (
    <>
      {/* eslint-disable-next-line @next/next/no-img-element -- an 18px SVG has nothing to optimize */}
      <img src="/icon.svg" alt="" width={18} height={18} />
      <span className="mark-text">Open Portfolio</span>
    </>
  );

  if (onClick) {
    return (
      <button
        type="button"
        className={`${cls} mark-btn`}
        aria-label={ariaLabel ?? 'Open Portfolio'}
        title={title}
        onClick={onClick}
      >
        {inner}
      </button>
    );
  }

  return (
    <Link className={cls} href="/" aria-label={ariaLabel} title={title}>
      {inner}
    </Link>
  );
}
