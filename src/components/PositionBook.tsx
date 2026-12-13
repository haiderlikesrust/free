import { useMemo, useState } from 'react'
import { ArrowUpRight, CircleCheck, Clock3 } from 'lucide-react'
import type { Position } from '@/types/simulation'

function Sparkline({ values, positive }: { values: number[]; positive: boolean }) {
  const min = Math.min(...values)
  const max = Math.max(...values)
  const spread = max - min || 1
  const points = values.map((value, index) => `${(index / Math.max(values.length - 1, 1)) * 100},${30 - ((value - min) / spread) * 26}`).join(' ')
  return (
    <svg className="sparkline" viewBox="0 0 100 34" role="img" aria-label={`${positive ? 'Positive' : 'Negative'} paper price trend`} preserveAspectRatio="none">
      <polyline points={points} fill="none" stroke={positive ? '#c8f56a' : '#ef897e'} strokeWidth="1.8" vectorEffect="non-scaling-stroke" />
    </svg>
  )
}

function age(timestamp: number) {
  const minutes = Math.max(0, Math.floor((Date.now() - timestamp) / 60000))
  return minutes < 1 ? 'now' : `${minutes}m ago`
}

export function PositionBook({ positions, expanded = false }: { positions: Position[]; expanded?: boolean }) {
  const [filter, setFilter] = useState<'open' | 'closed' | 'all'>('open')
  const filtered = useMemo(
    () => positions.filter((position) => filter === 'all' || position.status === filter),
    [filter, positions],
  )
  const openCount = positions.filter((position) => position.status === 'open').length

  return (
    <section className="panel positions-panel" aria-labelledby="positions-title">
      <div className="panel-heading positions-heading">
        <div>
          <p className="section-label">MIRROR BOOK</p>
          <h2 id="positions-title">Paper positions <span className="count-badge">{openCount} open</span></h2>
        </div>
        <div className="book-filters" aria-label="Position status filter">
          {(['open', 'closed', 'all'] as const).map((item) => (
            <button key={item} type="button" className={filter === item ? 'active' : ''} onClick={() => setFilter(item)} aria-pressed={filter === item}>
              {item.charAt(0).toUpperCase() + item.slice(1)}
            </button>
          ))}
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="empty-state">
          <CircleCheck size={24} />
          <strong>No {filter} positions</strong>
          <span>New mirrored launches will appear here automatically.</span>
        </div>
      ) : (
        <>
          <div className="positions-desktop">
            <table className="positions-table">
              <thead>
                <tr>
                  <th>Token</th>
                  <th>Dev buy</th>
                  <th>Paper value</th>
                  <th>Unrealized</th>
                  <th>Chips sold</th>
                  <th>{expanded ? 'Realized' : 'Next exit'}</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((position) => {
                  const pnl = (position.multiple - 1) * 100
                  const positive = pnl >= 0
                  return (
                    <tr key={position.id}>
                      <td>
                        <div className="token-cell">
                          <span className="token-mark" style={{ '--token-accent': position.accent } as React.CSSProperties}>{position.ticker.slice(0, 2)}</span>
                          <div><strong>{position.ticker}</strong><span>{position.name} · {age(position.createdAt)}</span></div>
                        </div>
                      </td>
                      <td className="mono">{position.initialSol.toFixed(2)} SOL</td>
                      <td>
                        <div className="value-cell"><strong className="mono">{position.currentValue.toFixed(2)} SOL</strong><Sparkline values={position.priceHistory} positive={positive} /></div>
                      </td>
                      <td className={positive ? 'positive mono' : 'negative mono'}>{positive ? '+' : ''}{pnl.toFixed(1)}%</td>
                      <td>
                        <div className="chip-progress"><span><i style={{ width: `${position.soldPercent}%` }} /></span><b className="mono">{Math.round(position.soldPercent)}%</b></div>
                      </td>
                      <td className="mono muted-cell">
                        {position.status === 'closed' ? <span className="closed-label"><CircleCheck size={13} /> Closed</span> : expanded ? `${position.realizedSol.toFixed(2)} SOL` : `+${position.targets[position.nextTargetIndex]?.toFixed(0) ?? '—'}%`}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
          <div className="positions-mobile">
            {filtered.map((position) => {
              const pnl = (position.multiple - 1) * 100
              const positive = pnl >= 0
              return (
                <article className="position-card" key={position.id}>
                  <div className="position-card-top">
                    <div className="token-cell">
                      <span className="token-mark" style={{ '--token-accent': position.accent } as React.CSSProperties}>{position.ticker.slice(0, 2)}</span>
                      <div><strong>{position.ticker}</strong><span>{position.name}</span></div>
                    </div>
                    <span className={positive ? 'positive mono' : 'negative mono'}>{positive ? '+' : ''}{pnl.toFixed(1)}%</span>
                  </div>
                  <Sparkline values={position.priceHistory} positive={positive} />
                  <div className="position-card-stats">
                    <span>Value <b className="mono">{position.currentValue.toFixed(2)} SOL</b></span>
                    <span>Entry <b className="mono">{position.initialSol.toFixed(2)} SOL</b></span>
                    <span>Sold <b className="mono">{Math.round(position.soldPercent)}%</b></span>
                  </div>
                  <div className="position-card-foot">
                    <span><Clock3 size={13} /> {age(position.createdAt)}</span>
                    <span>{position.status === 'closed' ? 'Fully exited' : `Next chip +${position.targets[position.nextTargetIndex]?.toFixed(0) ?? '—'}%`} <ArrowUpRight size={13} /></span>
                  </div>
                </article>
              )
            })}
          </div>
        </>
      )}
    </section>
  )
}
