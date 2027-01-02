import type { CSSProperties, ReactNode } from 'react';
import { fadeBackground } from '@/lib/card';
import {
  countChains,
  formatCompactMoney,
  formatDay,
  formatStamp,
  shortAddress,
} from '@/lib/format';
import type { ResolvedPortfolioPageData } from '@/lib/portfolio-pages/resolve';
import type { PagePalette } from '@/lib/portfolio-pages/spec';
import { PAGE_DESIGNS, pageEraColor, pageRamp } from '@/lib/portfolio-pages/theme';
import { eraBand, eraLabel } from '@/lib/story';
import type { ChainTotal } from '@/lib/types';
import { CARD_SIZE, ChainMark } from './share-card';

type Logos = Map<string, string | null>;

const ROW_MIN_HEIGHT = 26;
const REST_ROW_HEIGHT = 44;
const CARD_PILE = 12;

function fitTextSize(text: string, maxSlot: number, fitsChars: number): number {
  return text.length <= fitsChars ? maxSlot : Math.max(36, Math.floor((maxSlot * fitsChars) / text.length));
}

export function CustomPageCard({
  data,
  palette,
  logos,
  brand,
  curve,
}: {
  data: ResolvedPortfolioPageData;
  palette: PagePalette;
  logos: Logos;
  brand: string;
  curve: string | null;
}) {
  const d = PAGE_DESIGNS[palette];
  const { masthead } = data;
  const fade = d.layout === 'fade';
  const flow = d.layout === 'flow';
  const layers = masthead.heroLayers;
  const others = masthead.heroOthers;
  const ramp = pageRamp(palette, layers.length);
  const rowPadding = flow ? '0 48px' : fade ? '0 40px 0 640px' : '0 40px';

  const isCompare = masthead.mode === 'compare' && masthead.compare !== null;
  const isStory = masthead.mode === 'story' && masthead.story !== null;

  const headlineText = isStory
    ? masthead.story!.age
    : isCompare
      ? `${formatCompactMoney(masthead.compare!.first.totalUsd)} vs ${formatCompactMoney(masthead.compare!.second.totalUsd)}`
      : formatCompactMoney(masthead.totalUsd);

  const totalSlot = flow ? (isCompare ? 72 : 94) : isCompare ? 60 : 82;
  const totalSize = fitTextSize(headlineText, totalSlot, flow ? (isCompare ? 16 : 11) : isCompare ? 13 : 8);

  const subtitleLine = isStory
    ? `on-chain since ${formatDay(masthead.story!.since)} · ${countChains(masthead.chainCount)}`
    : isCompare
      ? `${masthead.compare!.first.displayLabel} vs ${masthead.compare!.second.displayLabel}`
      : masthead.subtitle
        ? masthead.subtitle
        : `across ${countChains(masthead.chainCount)}`;

  const walletPills = (
    <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'nowrap', overflow: 'hidden', maxWidth: flow ? 820 : 400 }}>
      {masthead.wallets.slice(0, 3).map((w, idx) => (
        <div
          key={w.id}
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            padding: '4px 12px',
            borderRadius: 4,
            background: idx === 0 ? d.restBg : 'transparent',
            color: idx === 0 ? d.restInk : d.muted,
            border: idx === 0 ? `1px solid ${d.restBg}` : `1px solid ${d.muted}`,
            fontSize: 20,
            fontWeight: 500,
            whiteSpace: 'nowrap',
          }}
        >
          <span>{w.displayLabel}</span>
          {masthead.wallets.length === 1 && w.displayLabel !== shortAddress(w.address) && (
            <span style={{ opacity: 0.78, fontWeight: 400 }}>{shortAddress(w.address)}</span>
          )}
        </div>
      ))}
    </div>
  );

  const brandMark = <div style={{ fontSize: 24, color: d.muted, whiteSpace: 'nowrap' }}>{brand}</div>;
  const stamp = <div style={{ fontSize: 22, color: d.muted }}>{formatStamp(masthead.generatedAt)}</div>;

  const titleEl = (
    <div
      style={{
        fontSize: flow ? 34 : 30,
        lineHeight: 1.15,
        fontWeight: 600,
        letterSpacing: -0.6,
        color: d.ink,
        overflow: 'hidden',
        whiteSpace: 'nowrap',
        textOverflow: 'ellipsis',
      }}
    >
      {masthead.title}
    </div>
  );

  const totalEl = (
    <div
      style={{
        display: 'flex',
        alignItems: 'flex-end',
        height: totalSlot,
        fontSize: totalSize,
        lineHeight: 1,
        fontWeight: 500,
        letterSpacing: -totalSize * 0.04,
      }}
    >
      {headlineText}
    </div>
  );

  const sayEl = (
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        marginTop: 10,
        fontSize: 23,
        color: d.muted,
        overflow: 'hidden',
        whiteSpace: 'nowrap',
        textOverflow: 'ellipsis',
      }}
    >
      {subtitleLine}
    </div>
  );

  const splitEl = (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6, width: 280, fontSize: 23, lineHeight: 1.2 }}>
      {(
        [
          ['Tokens', formatCompactMoney(masthead.tokensUsd)],
          ['Positions', formatCompactMoney(masthead.positionsUsd)],
        ] as const
      ).map(([label, val]) => (
        <div key={label} style={{ display: 'flex', gap: 20, justifyContent: 'space-between' }}>
          <span style={{ color: d.muted }}>{label}</span>
          <span style={{ fontWeight: 500 }}>{val}</span>
        </div>
      ))}
    </div>
  );

  const row = (
    key: string | number,
    size: CSSProperties,
    band: string,
    ink: string,
    left: ReactNode[],
    right: string,
  ) => (
    <div
      key={key}
      style={{
        ...size,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        padding: rowPadding,
        background: fade ? fadeBackground(band, d.bg) : band,
        color: ink,
        fontSize: 18,
        fontWeight: 500,
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>{left}</div>
      <span>{right}</span>
    </div>
  );

  const grows = (grow: number): CSSProperties => ({ flex: `${grow} 1 0`, minHeight: ROW_MIN_HEIGHT });

  const pile = (chains: ChainTotal[]) => (
    <div key="pile" style={{ display: 'flex' }}>
      {chains.slice(0, CARD_PILE).map((c, k) => (
        <div key={c.id} style={{ display: 'flex', marginLeft: k ? -6 : 0 }}>
          <ChainMark src={logos.get(c.id)} name={c.name} ring={d.ring} />
        </div>
      ))}
    </div>
  );

  const chainRows = layers.map((c, i) =>
    row(
      c.id,
      grows(Math.max(c.share, 1)),
      ramp[i].color,
      ramp[i].ink,
      [<ChainMark key="mark" src={logos.get(c.id)} name={c.name} ring={d.ring} />, c.name],
      `${c.share.toFixed(1)}%`,
    ),
  );

  const eraRows = isStory
    ? masthead.story!.eras.map((era, i) => {
        const band = eraBand(i, masthead.story!.eras.length);
        const swatch = pageEraColor(palette, band);
        return row(
          era.year,
          grows(era.grow),
          swatch.color,
          swatch.ink,
          [pile(era.chains), <span key="label">{eraLabel(era.chains)}</span>],
          String(era.year),
        );
      })
    : null;

  const restRow =
    !isStory && others
      ? row(
          'rest',
          { height: REST_ROW_HEIGHT },
          d.restBg,
          d.restInk,
          [pile(others.chains), `Other ${others.chains.length} chains`],
          `${others.share.toFixed(1)}%`,
        )
      : null;

  const emptyStrata =
    !eraRows && chainRows.length === 0 && !restRow ? (
      <div
        style={{
          flex: 1,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          background: d.ramp[0],
          color: d.muted,
          fontSize: 22,
        }}
      >
        Live on-chain portfolio brief
      </div>
    ) : null;

  const trend = curve ? (
    // eslint-disable-next-line @next/next/no-img-element -- Satori renders native img elements
    <img
      src={curve}
      width={CARD_SIZE.width}
      height={260}
      alt=""
      style={{ position: 'absolute', top: 0, left: 0, width: CARD_SIZE.width, height: 260 }}
    />
  ) : null;

  const column = (
    <div
      style={{
        flex: 1,
        display: 'flex',
        flexDirection: 'column',
        minWidth: 0,
        ...(flow
          ? {}
          : {
              height: CARD_SIZE.height,
              flex: 'none',
              width: fade ? CARD_SIZE.width : CARD_SIZE.width - 500,
            }),
      }}
    >
      <div style={{ flex: 1, display: 'flex', flexDirection: 'column' }}>
        {eraRows ?? (chainRows.length ? chainRows : emptyStrata)}
      </div>
      {restRow}
    </div>
  );

  const frame: CSSProperties = {
    ...CARD_SIZE,
    display: 'flex',
    background: d.bg,
    color: d.ink,
    fontFamily: 'Libre Franklin',
    position: 'relative',
  };

  if (flow) {
    return (
      <div style={{ ...frame, flexDirection: 'column' }}>
        <div
          style={{
            position: 'relative',
            overflow: 'hidden',
            display: 'flex',
            flexDirection: 'column',
            padding: '30px 48px 24px',
            background: d.head ?? d.bg,
          }}
        >
          {trend}
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 24 }}>
            {walletPills}
            {brandMark}
          </div>
          <div style={{ display: 'flex', marginTop: 14 }}>{titleEl}</div>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', marginTop: 6 }}>
            {totalEl}
            {!isCompare && <div style={{ display: 'flex', marginBottom: 4 }}>{splitEl}</div>}
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 24 }}>
            {sayEl}
            {stamp}
          </div>
        </div>
        {column}
      </div>
    );
  }

  const sidePanel = (
    <div
      style={{
        position: (fade ? 'absolute' : 'relative') as CSSProperties['position'],
        width: 500,
        flex: 'none',
        padding: 44,
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'space-between',
        background: d.side ?? 'transparent',
        overflow: 'hidden',
        ...(fade ? { top: 0, bottom: 0, left: 0 } : {}),
      }}
    >
      {curve && (
        // eslint-disable-next-line @next/next/no-img-element -- Satori renders native img elements
        <img
          src={curve}
          width={500}
          height={320}
          alt=""
          style={{ position: 'absolute', top: 0, left: 0, width: 500, height: 320 }}
        />
      )}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
        {walletPills}
        {titleEl}
        <div style={{ display: 'flex', flexDirection: 'column' }}>
          {totalEl}
          {sayEl}
        </div>
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        {!isCompare && splitEl}
        {stamp}
        <div style={{ display: 'flex', marginTop: 4 }}>{brandMark}</div>
      </div>
    </div>
  );

  return (
    <div style={{ ...frame, flexDirection: 'row' }}>
      {fade ? (
        <>
          {column}
          {sidePanel}
        </>
      ) : (
        <>
          {sidePanel}
          {column}
        </>
      )}
    </div>
  );
}
