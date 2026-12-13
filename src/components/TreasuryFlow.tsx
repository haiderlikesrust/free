import { ArrowDown, ArrowRight, Coins, Flame, Landmark, LockKeyhole } from 'lucide-react'
import type { SimulationState } from '@/types/simulation'
import { formatTokens } from '@/lib/simulation'

export function TreasuryFlow({ state }: { state: SimulationState }) {
  const { settings } = state
  const available = Math.max(0, state.treasury - settings.retainer)
  const nextBuy = Math.min(settings.maxPosition, available)
  const progress = Math.min(100, (available / settings.maxPosition) * 100)

  return (
    <section className="panel treasury-panel" aria-labelledby="treasury-title">
      <div className="panel-heading">
        <div>
          <p className="section-label">CAPITAL ROUTER</p>
          <h2 id="treasury-title">Treasury logic</h2>
        </div>
        <span className="rule-version mono">RULESET / 01</span>
      </div>

      <div className="treasury-balance">
        <span>Liquid paper treasury</span>
        <strong className="mono">{state.treasury.toFixed(2)} <small>SOL</small></strong>
        <div className="treasury-availability"><span>{available.toFixed(2)} SOL deployable</span><span>{settings.retainer.toFixed(2)} SOL locked</span></div>
      </div>

      <div className="flow-diagram">
        <div className="flow-node">
          <span className="flow-icon"><Coins size={18} /></span>
          <div><strong>Creator fees</strong><span>{state.creatorFees.toFixed(2)} SOL collected</span></div>
        </div>
        <ArrowDown className="flow-arrow" size={16} />
        <div className="flow-node">
          <span className="flow-icon"><LockKeyhole size={18} /></span>
          <div><strong>Reserve protected</strong><span>Retainer stays untouched</span></div>
          <b className="mono">{settings.retainer.toFixed(1)} SOL</b>
        </div>
        <ArrowDown className="flow-arrow" size={16} />
        <div className="flow-node active-node">
          <span className="flow-icon"><Landmark size={18} /></span>
          <div><strong>Next mirrored dev buy</strong><span>Capped at {settings.maxPosition.toFixed(1)} SOL</span></div>
          <b className="mono">{nextBuy.toFixed(2)} SOL</b>
        </div>
      </div>

      <div className="funding-meter">
        <div><span>8 SOL funding progress</span><b className="mono">{progress.toFixed(0)}%</b></div>
        <span className="meter-track"><i style={{ width: `${progress}%` }} /></span>
        <small>{nextBuy >= settings.maxPosition ? 'Full-size paper buy unlocked' : `${(settings.maxPosition - nextBuy).toFixed(2)} SOL until full-size buy`}</small>
      </div>

      <div className="burn-route">
        <span className="burn-route-icon"><Flame size={19} /></span>
        <div><strong>Profits + excess treasury</strong><span>Automatic BWAM paper buyback & burn</span></div>
        <ArrowRight size={16} />
        <b className="mono">{formatTokens(state.totalBurnedTokens)} <small>BWAM</small></b>
      </div>
    </section>
  )
}
