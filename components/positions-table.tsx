'use client';

import { Fragment, useEffect, useRef, useState } from 'react';
import { formatShare } from '@/lib/format';
import { healthLevel, previewList } from '@/lib/portfolio';
import { useToggleSet } from '@/lib/use-toggle-set';
import { useOptionalPageController } from './agent/page-controller';
import { Amount } from './amount';
import { Caret } from './caret';
import { Money } from './money';
import { Price, Unpriced } from './price';
import type { Position, PositionAsset } from '@/lib/types';
import { SOURCE_ROWS } from '@/lib/data-sources';
import { DataSource } from './data-source';
import { Logo } from './logo';
import { Rail } from './rail';

function AskLineIcon() {
  return (
    <svg width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
      <path d="M8 2.25 9.5 6.5 13.75 8 9.5 9.5 8 13.75 6.5 9.5 2.25 8 6.5 6.5Z" strokeLinejoin="round" />
    </svg>
  );
}

function AssetRows({ title, rows }: { title: string; rows: PositionAsset[] }) {
  if (!rows.length) return null;
  return (
    <div className="ledger-group">
      {/* Each group's title row doubles as column headings, right above the numbers */}
      <div className="ledger-row ledger-head">
        <h3>{title}</h3>
        <span>Amount</span>
        <span className="col-price">Price</span>
        <span>Value</span>
      </div>
      {rows.map((a, i) => (
        <div className="ledger-row" key={`${a.tokenId}:${i}`}>
          <span className="asset"><Logo src={a.logoUrl} label={a.symbol} /><span>{a.symbol}</span></span>
          <span className="quiet"><Amount value={a.amount} /></span>
          <span className="quiet col-price"><Price value={a.price} /></span>
          <span className="strong">{a.price === null ? <Unpriced /> : <Money value={a.value} />}</span>
        </div>
      ))}
    </div>
  );
}

export function PositionsTable({ positions, total, chainName, curl, sourceChain, scope, focusedKey }: {
  positions: Position[]; total: number; chainName: (id: string) => string; curl: string; sourceChain: string | null; scope: string[] | null;
  focusedKey?: { key: string; nonce: number } | null;
}) {
  const controller = useOptionalPageController();
  const [open, toggle] = useToggleSet();
  const [all, setAll] = useState(false);
  const [highlightKey, setHighlightKey] = useState<string | null>(null);
  const sectionRef = useRef<HTMLElement>(null);

  const focusedMatch = focusedKey
    ? positions.find((p) => `${p.chain}:${p.poolId}` === focusedKey.key)
    : undefined;
  const effectiveShowAll = all || Boolean(focusedMatch);
  const { visible, expandable } = previewList(positions, effectiveShowAll);

  useEffect(() => {
    if (!focusedKey || !focusedMatch) return;
    const matchKey = `${focusedMatch.chain}:${focusedMatch.poolId}`;
    const row = sectionRef.current?.querySelector<HTMLElement>(
      `tr[data-item-key="${CSS.escape(matchKey)}"]`,
    );
    row?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    const start = setTimeout(() => setHighlightKey(matchKey), 0);
    const clear = setTimeout(() => setHighlightKey(null), 2200);
    return () => {
      clearTimeout(start);
      clearTimeout(clear);
    };
  }, [focusedKey, focusedMatch]);

  return (
    <section ref={sectionRef} className="block" aria-label="Positions">
      <Rail title="Positions" value={positions.reduce((s, p) => s + p.net, 0)} total={total} />
      <div>
        {positions.length ? (
          <table className="wallet-table">
            {/* A position's Value is its net value; amounts and prices appear only in the expanded details, with headings in each group's title row */}
            <colgroup><col /><col className="c-value" /><col className="c-share" /></colgroup>
            <thead><tr><th scope="col">Position</th><th scope="col" className="col-value">Value</th><th scope="col" className="col-share">Share</th></tr></thead>
            <tbody>
              {visible.map((p) => {
                const key = `${p.chain}:${p.poolId}`;
                const expanded = open.has(key) || (focusedMatch ? `${focusedMatch.chain}:${focusedMatch.poolId}` === key : false);
                const triggerAsk = controller?.agentEnabled
                  ? () =>
                      controller.openAgent(
                        `Analyze the ${p.protocol} ${p.kind} position on ${chainName(p.chain)}: collateral, debt, and liquidation risk.`,
                        {
                          focusedEntity: {
                            kind: 'position',
                            key,
                            label: `${p.protocol} ${p.kind}`,
                            chain: p.chain,
                          },
                        },
                      )
                  : undefined;

                return (
                  <Fragment key={key}>
                    <tr
                      data-item-key={key}
                      className={highlightKey === key ? 'agent-focused-row' : undefined}
                    >
                      <td>
                        <span className="asset asset-top">
                          <Logo src={p.protocolLogoUrl} label={p.protocol} />
                          <span className="text">
                            <span className="title agent-title-inline">
                              <button
                                type="button"
                                className="position agent-title-toggle"
                                aria-expanded={expanded}
                                onClick={() => toggle(key)}
                              >
                                <span className="strong">{p.protocol}</span>
                                <Caret />
                              </button>
                              {triggerAsk && (
                                <button
                                  type="button"
                                  className="agent-row-ask"
                                  aria-label={`Ask AI about ${p.protocol} position`}
                                  title={`Ask AI about ${p.protocol}`}
                                  onClick={triggerAsk}
                                >
                                  <AskLineIcon />
                                  <span>Ask</span>
                                </button>
                              )}
                            </span>
                            <span className="sub">{p.kind}{p.assets.length ? `, ${p.assets.join(' and ')}` : ''} on {chainName(p.chain)}</span>
                            {/* Debt and health factor describe the same thing, so they share a line that shows without expanding */}
                            {p.debt > 0 && <span className="sub">Borrowed <Money value={p.debt} />{p.health !== null && <> · <span className={`health ${healthLevel(p.health) ?? ''}`}>Health factor {p.health.toFixed(2)}</span></>}</span>}
                          </span>
                        </span>
                      </td>
                      <td className="strong col-value"><Money value={p.net} /></td>
                      <td className="quiet col-share">{formatShare(p.net, total)}</td>
                    </tr>
                    {expanded && (
                      <tr className={highlightKey === key ? 'position-detail agent-focused-row' : 'position-detail'}>
                        <td colSpan={3}>
                          <div className="ledger">
                            <AssetRows title="Supplied" rows={p.supplied} />
                            <AssetRows title="Borrowed" rows={p.borrowed} />
                            <AssetRows title="Rewards" rows={p.rewards} />
                            {triggerAsk && (
                              <div className="agent-detail-ask">
                                <button type="button" onClick={triggerAsk}>
                                  <AskLineIcon />
                                  <span>Ask AI about this holding →</span>
                                </button>
                              </div>
                            )}
                          </div>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        ) : <p className="omitted" style={{ borderTop: 0, paddingTop: 0 }}>No positions on these chains.</p>}
        {expandable && (
          <div className="more">
            <button className="text-btn" onClick={() => setAll(!effectiveShowAll)}>{effectiveShowAll ? 'Show fewer' : `Show all ${positions.length} positions`}</button>
          </div>
        )}
        <DataSource rows={SOURCE_ROWS.positions(sourceChain ?? '{chain}')} chain={sourceChain} scope={scope} curl={curl} />
      </div>
    </section>
  );
}
