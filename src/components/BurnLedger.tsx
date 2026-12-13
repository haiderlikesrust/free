import { useMemo, useState } from 'react'
import { Flame, TrendingUp } from 'lucide-react'
import type { BurnEvent } from '@/types/simulation'
import { formatTokens } from '@/lib/simulation'

export function BurnLedger({ burns, bwamPrice }: { burns: BurnEvent[]; bwamPrice: number }) {
  const [filter, setFilter] = useState<'all' | 'profit' | 'treasury'>('all')
  const filtered = useMemo(() => burns.filter((burn) => {
    if (filter === 'profit') return burn.source === 'Position profit'
    if (filter === 'treasury') return burn.source === 'Excess treasury'
    return true
  }), [burns, filter])
  const totalTokens = burns.reduce((sum, burn) => sum + burn.tokens, 0)
  const totalSol = burns.reduce((sum, burn) => sum + burn.sol, 0)

  return (
    <section className="panel burn-ledger-panel" aria-labelledby="burn-ledger-title">
      <div className="panel-heading burn-heading">
        <div>
          <p className="section-label">PROOF OF BURN</p>
          <h2 id="burn-ledger-title">Paper burn ledger</h2>
        </div>
        <div className="book-filters" aria-label="Burn source filter">
          {(['all', 'profit', 'treasury'] as const).map((item) => (
            <button key={item} type="button" className={filter === item ? 'active' : ''} onClick={() => setFilter(item)} aria-pressed={filter === item}>{item.charAt(0).toUpperCase() + item.slice(1)}</button>
          ))}
        </div>
      </div>
      <div className="burn-summary">
        <div><span>BWAM removed</span><strong className="mono">{formatTokens(totalTokens)}</strong></div>
        <div><span>Buyback value</span><strong className="mono">{totalSol.toFixed(2)} SOL</strong></div>
        <div><span>Paper BWAM price</span><strong className="mono positive">${bwamPrice.toFixed(5)} <TrendingUp size={15} /></strong></div>
      </div>
      <div className="burn-list">
        {filtered.length === 0 ? <div className="empty-state"><Flame size={24} /><strong>No burns in this category yet</strong><span>Keep the simulator running to generate paper profit.</span></div> : filtered.map((burn, index) => (
          <article className="burn-row" key={burn.id}>
            <span className="burn-index mono">{String(index + 1).padStart(2, '0')}</span>
            <span className="burn-flame"><Flame size={17} /></span>
            <div className="burn-main"><strong>{burn.reference}</strong><span>{burn.source} · {new Date(burn.timestamp).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</span></div>
            <div className="burn-amount"><strong className="mono">−{formatTokens(burn.tokens)} BWAM</strong><span className="mono">{burn.sol.toFixed(3)} SOL buyback</span></div>
            <span className="verified-badge">SIMULATED</span>
          </article>
        ))}
      </div>
    </section>
  )
}
