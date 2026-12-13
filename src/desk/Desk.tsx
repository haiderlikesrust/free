import { useEffect, useMemo, useRef, useState } from 'react'
import { Check, Copy, Sparkles } from 'lucide-react'
import { Toaster, toast } from 'sonner'
import '@fontsource-variable/geist'
import '@fontsource-variable/geist-mono'
import { useEngine } from '@/hooks/use-engine'
import type { Bar, EngineAction, HardLimits, MarketTrade, Rejection, SafetyStop, StandingOrder, Stats, Strategy, StrategyChange, Thought } from '@/types/engine'
import { BRAND } from './brand'
import { LiveChart } from './LiveChart'
import { Logo } from './Logo'
import { ago, clock, compact, shortAddress, sol, span, usd } from './format'

/** The market cap in whole dollars, easing to each new value so the digits roll. */
function CapNumber({ value }: { value: number }) {
  const [shown, setShown] = useState(0)
  const current = useRef(0)
  useEffect(() => {
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    let frame = 0
    const step = () => {
      const gap = value - current.current
      if (still || !current.current || Math.abs(gap) <= Math.max(0.5, Math.abs(value) * 1e-6)) {
        current.current = value
        setShown(value)
        return
      }
      current.current += gap * 0.14
      setShown(current.current)
      frame = requestAnimationFrame(step)
    }
    frame = requestAnimationFrame(step)
    return () => cancelAnimationFrame(frame)
  }, [value])
  if (!value || !shown) return <strong className="num">—</strong>
  return <strong className="num">${shown >= 1000 ? Math.round(shown).toLocaleString('en-US') : shown.toFixed(2)}</strong>
}

/** How far the price has moved over the last five minutes, or since the engine started watching. */
function Delta({ bars }: { bars: Bar[] }) {
  const change = useMemo(() => {
    if (bars.length < 2) return null
    const last = bars[bars.length - 1]
    let base = bars[0]
    for (let i = bars.length - 1; i >= 0; i -= 1) {
      if (bars[i].t <= last.t - 300_000) { base = bars[i]; break }
    }
    return { pct: (last.c / base.c - 1) * 100, sec: (last.t - base.t) / 1000 }
  }, [bars])
  if (!change || change.sec < 5) return null
  const flat = Math.abs(change.pct) < 0.005
  return (
    <span className={`delta ${flat ? '' : change.pct > 0 ? 'up' : 'down'}`}>
      {flat ? '' : change.pct > 0 ? '▲' : '▼'} {Math.abs(change.pct).toFixed(2)}%
      <small>past {span(change.sec)}</small>
    </span>
  )
}

/** Ticks on its own so the rest of the page does not re-render ten times a second. */
function NextThought({ at, thinking, wakeMovePct, paced, funded }: { at: number; thinking: boolean; wakeMovePct: number; paced: boolean; funded: boolean }) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 100)
    return () => window.clearInterval(timer)
  }, [])
  if (thinking) return <span className="next thinking"><span><i />Thinking</span></span>
  if (!funded) return <span className="next"><span>Thinks again <b>when fees arrive</b></span><small>the tank is spent, so no thought is paid for until then</small></span>
  const left = Math.max(0, (at - now) / 1000)
  return (
    <span className="next">
      <span>Thinks again in <b className="num">{left >= 120 ? span(left) : `${left.toFixed(1)}s`}</b></span>
      {paced
        ? <small>spaced out so today’s AI budget lasts; its reflexes keep working</small>
        : wakeMovePct > 0 && <small>or sooner, if the price moves {wakeMovePct}% in a minute</small>}
    </span>
  )
}

function Tile({ label, value, detail, tone, bar }: { label: string; value: string; detail: string; tone?: string; bar?: number }) {
  return (
    <div className="tile">
      <span className="label">{label}</span>
      <strong className={`num ${tone ?? ''}`}>{value}</strong>
      <span className="detail">{detail}</span>
      {bar !== undefined && <span className="bar" aria-hidden="true"><i style={{ width: `${Math.min(100, Math.max(0, bar))}%` }} /></span>}
    </div>
  )
}

const MOVE_VERB: Record<EngineAction['kind'], string> = { buy: 'bought', sell: 'sold', burn: 'burned', claim: 'claimed fees' }
const MOVE_WHO: Record<EngineAction['source'], string> = { astra: 'Astra', order: 'Astra’s reflex', system: 'Engine' }

type Row = { key: string; t: number; move?: EngineAction; trade?: MarketTrade }

function Feed({ trades, actions, solUsd }: { trades: MarketTrade[]; actions: EngineAction[]; solUsd: number }) {
  const [everyone, setEveryone] = useState(true)
  const rows = useMemo(() => {
    const merged: Row[] = actions.map((move) => ({ key: `m${move.id}`, t: move.t, move }))
    if (everyone) for (const trade of trades) if (trade.actor === 'trader') merged.push({ key: `t${trade.id}`, t: trade.t, trade })
    return merged.sort((a, b) => b.t - a.t).slice(0, 50)
  }, [trades, actions, everyone])

  return (
    <section className="card feed">
      <header className="card-head">
        <h2>Trades</h2>
        <div className="segmented" role="group" aria-label="Which trades to show">
          <button type="button" className={everyone ? 'on' : ''} onClick={() => setEveryone(true)} aria-pressed={everyone}>Everyone</button>
          <button type="button" className={!everyone ? 'on' : ''} onClick={() => setEveryone(false)} aria-pressed={!everyone}>Astra only</button>
        </div>
      </header>
      {rows.length === 0 && <p className="empty">Nothing yet. Trades appear here the second they land.</p>}
      <ul>
        {rows.map((row) => {
          const amount = row.move ? row.move.sol : row.trade!.sol
          const kind = row.move ? row.move.kind : row.trade!.side
          return (
            <li key={row.key} className={row.move ? 'mine' : ''}>
              <i className={`dot ${row.move ? kind : 'other'}`} />
              <div className="who">
                <b>{row.move ? `${MOVE_WHO[row.move.source]} ${MOVE_VERB[row.move.kind]}` : `Trader ${kind === 'buy' ? 'bought' : 'sold'}`}</b>
                {row.move && <p>{row.move.why}</p>}
              </div>
              <div className="amount">
                <b className={`num ${row.move ? '' : kind}`}>{usd(amount * solUsd)} <small>USDC</small></b>
                <span className="num">{sol(amount)} SOL · {clock(row.t)}</span>
              </div>
            </li>
          )
        })}
      </ul>
    </section>
  )
}

const WHEN: Record<StandingOrder['when'], (o: StandingOrder) => string> = {
  drop: (o) => `If the price drops ${o.pct}% within ${span(o.windowSec)}`,
  rise: (o) => `If the price rises ${o.pct}% within ${span(o.windowSec)}`,
  quiet: (o) => `If nobody trades for ${span(o.windowSec)}`,
  below_cost: (o) => `While the price is ${o.pct}% or more under its cost`,
  above_cost: (o) => `While the price is ${o.pct}% or more over its cost`,
  big_sell: (o) => `If one trader sells ${sol(o.sol)} SOL or more`,
  big_buy: (o) => `If one trader buys ${sol(o.sol)} SOL or more`,
  volume_spike: (o) => `If traders do ${sol(o.sol)} SOL of volume within ${span(o.windowSec)}`,
}
const size = (pct: number) => (pct >= 99.95 ? 'all' : `${pct.toFixed(pct < 10 && pct % 1 ? 1 : 0)}%`)
const DO: Record<StandingOrder['do'], (o: StandingOrder) => string> = {
  buy: (o) => `buy with ${size(o.sizePct)} of its spendable SOL`,
  buy_and_burn: (o) => `buy and burn with ${size(o.sizePct)} of its spendable SOL`,
  sell: (o) => `sell ${size(o.sizePct)} of its tokens`,
  burn: (o) => `burn ${size(o.sizePct)} of its tokens`,
}

function Reflexes({ orders }: { orders: StandingOrder[] }) {
  return (
    <section className="card">
      <header className="card-head"><h2>Reflexes</h2><span className="hint">What Astra left running between thoughts</span></header>
      {orders.length === 0 && <p className="empty">None. Astra is acting only when it thinks.</p>}
      <ul className="reflexes">
        {orders.map((order) => (
          <li key={order.id}>
            <b>{WHEN[order.when](order)}, {DO[order.do](order)}.</b>
            <p>{order.why}</p>
            <span className="num">Fired {order.fired}× · rests {span(order.cooldownSec)}</span>
            {order.waiting && <span className="waiting">Waiting: {order.waiting}</span>}
          </li>
        ))}
      </ul>
    </section>
  )
}

function Meter({ label, used, cap, text }: { label: string; used: number; cap: number; text: string }) {
  const pct = cap > 0 ? Math.min(100, (used / cap) * 100) : 0
  return (
    <div className="meter">
      <div><span>{label}</span><b className="num">{text}</b></div>
      <span className="track"><i className={pct > 85 ? 'hot' : ''} style={{ width: `${pct}%` }} /></span>
    </div>
  )
}

/** Ticks down to the moment a safety stop lifts. */
function StopRow({ stop, now }: { stop: SafetyStop; now: number }) {
  const left = stop.until === null ? '' : ` · lifts in ${span(Math.max(0, (stop.until - now) / 1000))}`
  return <li className="tripped"><b>{stop.title}</b><p>{stop.detail}</p><span className="num">Holds back {stop.blocks}{left}</span></li>
}

function Limits({ limits, stats, rejections }: { limits: HardLimits; stats: Stats; rejections: Rejection[] }) {
  const sellCap = stats.tankValueSol * limits.hourlySellX
  const stops = stats.stops ?? []
  const armed: string[] = []
  if (limits.crashPausePct > 0) armed.push(`a ${limits.crashPausePct}% fall in ten minutes pauses buying for ${span(limits.crashPauseSec)}`)
  if (limits.dailyLossPct > 0) armed.push(`a ${limits.dailyLossPct}% trading loss in a day stops buying to hold until the next day`)
  armed.push('stale prices or three failed transactions in a row put every move on hold')
  return (
    <section className="card">
      <header className="card-head"><h2>Rules</h2><span className="hint">Set in code. Astra cannot change them.</span></header>
      <div className="open">
        <span className="label">Open budget</span>
        <strong className="num">{usd(stats.spendableSol * stats.solUsd)}</strong>
        <p>Astra can spend all of it, in one buy or many, and burn every token it holds. Only {limits.reserveSol} SOL stays behind for network fees.</p>
      </div>
      <Meter label="Trades this minute" used={stats.tradesLastMin} cap={limits.maxTradesPerMin} text={`${stats.tradesLastMin} of ${limits.maxTradesPerMin}`} />
      <Meter label="Sold this hour" used={stats.soldHourSol} cap={sellCap} text={`${usd(stats.soldHourSol * stats.solUsd)} of ${usd(sellCap * stats.solUsd)}`} />
      <Meter label="AI spend today" used={stats.aiSpendTodayUsd} cap={limits.aiDailyBudgetUsd} text={`${usd(stats.aiSpendTodayUsd)} of ${usd(limits.aiDailyBudgetUsd)}`} />
      <ul className="rules">
        <li>It cannot trade against itself: the opposite trade needs the price to move {limits.minReversalPct}% first.</li>
        <li>Selling stays limited: one sell is at most {limits.maxSellPctOfTank}% of the tank and moves the price at most {limits.maxSellImpactPct}%.</li>
        {limits.noSellBelowCost && <li>It never sells below its own average cost.</li>}
        <li>{limits.aiSharePct}% of every fee claim {stats.oneWallet ? 'is set aside to pay' : 'pays'} for the AI. The other {100 - limits.aiSharePct}% is the tank.</li>
      </ul>
      <div className="stops">
        <span className="label">Safety stops {stops.length === 0 && <em>all clear</em>}</span>
        {stops.length > 0
          ? <ul>{stops.map((stop) => <StopRow key={stop.key} stop={stop} now={stats.t} />)}</ul>
          : <p>They trip and lift on their own: {armed.join('; ')}.</p>}
      </div>
      {rejections.length > 0 && (
        <div className="stopped">
          <span className="label">Stopped or cut by a rule</span>
          <ul>
            {rejections.slice(-4).reverse().map((r) => (
              <li key={r.id}><b>{r.rule}</b><p>Wanted to {r.attempted}. {r.detail}</p><span className="num">{clock(r.t)}</span></li>
            ))}
          </ul>
        </div>
      )}
    </section>
  )
}

const CHANGE: Record<StrategyChange, string> = {
  new: 'Invented a new strategy',
  switched: 'Switched strategy',
  revised: 'Changed its strategy',
  kept: 'Kept its strategy',
  none: '',
}

function Playbook({ strategies, solUsd, now }: { strategies: Strategy[]; solUsd: number; now: number }) {
  const sorted = [...strategies].sort((a, b) => Number(b.active) - Number(a.active) || b.lastUsedAt - a.lastUsedAt)
  return (
    <section className="card playbook">
      <header className="card-head">
        <h2>Playbook</h2>
        <span className="hint">Strategies Astra invented. It can write a new one or switch to any of these whenever it thinks.</span>
      </header>
      {sorted.length === 0 && <p className="empty">Empty. Astra saves each strategy here the first time it runs one.</p>}
      <ul>
        {sorted.map((s) => {
          const result = s.pnlSol * solUsd
          return (
            <li key={s.id} className={s.active ? 'running' : ''}>
              <div className="play-top">
                <b>{s.name}</b>
                {s.active ? <span className="tag on"><i />Running</span> : <span className="tag">Used {ago(s.lastUsedAt, now)}</span>}
              </div>
              <p>{s.description}</p>
              <dl>
                <div><dt>Ran for</dt><dd className="num">{span(s.activeSec)}</dd></div>
                <div><dt>Moves</dt><dd className="num">{s.moves}</dd></div>
                <div><dt>Trading</dt><dd className={`num ${result > 0.005 ? 'up' : result < -0.005 ? 'down' : ''}`}>{result >= 0 ? '+' : '−'}{usd(Math.abs(result))}</dd></div>
                <div><dt>Burned</dt><dd className="num">{usd((s.burnedSol ?? 0) * solUsd)}</dd></div>
              </dl>
              <span className="num meta">{s.orders.length} reflex{s.orders.length === 1 ? '' : 'es'} · used {s.timesUsed}× · invented {ago(s.createdAt, now)}</span>
            </li>
          )
        })}
      </ul>
    </section>
  )
}

function Thoughts({ thoughts, now }: { thoughts: Thought[]; now: number }) {
  return (
    <section className="card thoughts">
      <header className="card-head"><h2>Thought log</h2><span className="hint">Every time Astra woke up, and what it decided</span></header>
      {thoughts.length === 0 && <p className="empty">No thoughts yet.</p>}
      <ul>
        {thoughts.slice(-6).reverse().map((t) => (
          <li key={t.id}>
            <div><b>{t.stance}</b><span className="num">{ago(t.t, now)}</span></div>
            {t.strategyChange && CHANGE[t.strategyChange] && <span className={`change ${t.strategyChange}`}>{CHANGE[t.strategyChange]}</span>}
            <p>{t.thinking || t.style}</p>
            <span className="num meta">
              Woke: {t.trigger.toLowerCase()} · {t.actionsPlanned} move{t.actionsPlanned === 1 ? '' : 's'} · {t.ordersSet} reflex{t.ordersSet === 1 ? '' : 'es'} · sleeps {t.nextWakeSec}s
              {t.source === 'astra' ? ` · ${usd(t.costUsd)} · ${(t.latencyMs / 1000).toFixed(1)}s` : t.source === 'missed' ? ' · no answer, strategy kept' : ' · fallback policy'}
            </span>
            {t.error && <span className="num meta warn">{t.error}</span>}
          </li>
        ))}
      </ul>
    </section>
  )
}

export default function Desk() {
  const { state, connected, unreachable, local } = useEngine()
  const [copied, setCopied] = useState(false)
  const [scrolled, setScrolled] = useState(false)

  // The header is see-through at the top of the page and frosted once content slides under it.
  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 8)
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => window.removeEventListener('scroll', onScroll)
  }, [])

  useEffect(() => {
    document.documentElement.classList.add('desk-page')
    const title = document.title
    document.title = `${BRAND.name} · ${BRAND.tagline}`
    return () => {
      document.documentElement.classList.remove('desk-page')
      document.title = title
    }
  }, [])

  if (!state) {
    // Still fetching the first snapshot: only the mark, no message. A message here would flash on every visit.
    if (!unreachable) {
      return (
        <div className="desk offline loading" role="status" aria-label={`Loading ${BRAND.name}`}>
          <Logo />
        </div>
      )
    }
    return (
      <div className="desk offline">
        <Logo />
        {local ? (
          <>
            <h1>{BRAND.name} is not running yet</h1>
            <p>Start the engine in a terminal from the app folder. This page connects by itself.</p>
            <code className="num">npm run engine</code>
          </>
        ) : (
          <>
            <h1>{BRAND.name} is restarting</h1>
            <p>The desk comes back by itself in a moment. Nothing to do here.</p>
          </>
        )}
      </div>
    )
  }

  const { stats, coin, limits } = state
  const ticker = coin.ticker ? `$${coin.ticker}` : shortAddress(coin.mint)
  const unit = coin.ticker || 'tokens'
  const live = stats.mode === 'live'
  const k = stats.solUsd
  const priceUsd = stats.price * k
  const strategies = state.strategies ?? []
  const astra = stats.astra ?? (state.brain === 'astra' ? 'ok' : 'offline')
  const lastThought = state.thoughts[state.thoughts.length - 1]
  const lastChange = lastThought?.strategyChange && lastThought.strategyChange !== 'kept' ? CHANGE[lastThought.strategyChange] : ''

  const copyMint = async () => {
    try {
      await navigator.clipboard.writeText(coin.mint)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1600)
    } catch {
      toast.error('Clipboard is not available in this browser')
    }
  }

  return (
    <div className="desk">
      <Toaster position="bottom-right" theme="light" />

      <header className={`top ${scrolled ? 'scrolled' : ''}`}>
        <div className="brand"><Logo /><strong>{BRAND.name}</strong><span>{BRAND.tagline}</span></div>
        <div className="top-right">
          {!connected && <span className="chip warn">Reconnecting…</span>}
          <span className={`chip ${live ? 'live' : 'warn'}`} title={live ? 'Transactions are being sent' : 'Transactions are simulated against the live chain. None is sent.'}>
            <i />{live ? 'Live' : <>Unarmed<span className="more"> · nothing is sent</span></>}
          </span>
          <button type="button" className="chip coin" onClick={copyMint} title="Copy the coin address">
            <b>{ticker}</b><span className="num">{shortAddress(coin.mint)}</span>{copied ? <Check size={13} /> : <Copy size={13} />}
          </button>
        </div>
      </header>

      <section className="hero">
        <div className="cap">
          <span className="label">{ticker} market cap</span>
          <CapNumber value={stats.mcapSol * k} />
          <Delta bars={state.bars} />
          <span className="detail num">
            {k ? `${usd(priceUsd)} a token` : 'Waiting for the SOL price'} · {stats.venue === 'pool' ? 'PumpSwap pool' : 'bonding curve'} · {stats.tradeFeePct.toFixed(2)}% trade fee
          </span>
        </div>
        <div className="mind">
          <span className="label"><Sparkles size={13} />{astra === 'offline' ? 'Astra is offline · fallback policy' : astra === 'retrying' ? `Astra · ${state.model} · missed a call, strategy kept` : `Astra · ${state.model}`}</span>
          <h1>{stats.stance}{lastChange && <em>{lastChange}</em>}</h1>
          <p>{stats.style || 'Astra has not said yet how it is making this market.'}</p>
          <div className="mind-foot">
            <NextThought at={stats.nextWakeAt} thinking={stats.thinking} wakeMovePct={stats.wakeMovePct ?? 0} paced={stats.aiPaced ?? false} funded={stats.funded ?? true} />
            <span className="auto" title="Nobody can pause, wake or steer it from this page."><i />Fully automated</span>
          </div>
        </div>
      </section>

      <LiveChart bars={state.bars} actions={state.actions} scale={stats.supply * k} solUsd={k} />

      <section className="tiles">
        <Tile label="Creator fees claimed" value={usd(stats.feesClaimedSol * k)} detail={`${usd(stats.pendingFeesSol * k)} waiting · ${usd(stats.feesToAiSol * k)} ${stats.oneWallet ? 'set aside for the AI' : 'paid to the AI wallet'}`} />
        <Tile label="Tank" value={usd(stats.tankValueSol * k)} detail={`${usd((stats.spendableSol ?? 0) * k)} to spend · ${stats.inventoryPct.toFixed(0)}% in ${unit} (${compact(stats.tankTokens)})`} bar={stats.inventoryPct} />
        <Tile label="Burned" value={`${stats.burnedPct.toFixed(stats.burnedPct < 1 ? 4 : 2)}%`} detail={`${compact(stats.burnedTokens)} ${unit} gone for good`} tone="burn" />
        <Tile label="Astra’s bill" value={usd(stats.aiSpendUsd)} detail={`${stats.aiCalls} thought${stats.aiCalls === 1 ? '' : 's'} · ${usd(stats.aiSpendTodayUsd)} of ${usd(limits.aiDailyBudgetUsd)} today`} bar={limits.aiDailyBudgetUsd > 0 ? (stats.aiSpendTodayUsd / limits.aiDailyBudgetUsd) * 100 : 0} />
      </section>

      <Playbook strategies={strategies} solUsd={k} now={stats.t} />

      <section className="columns">
        <Feed trades={state.trades} actions={state.actions} solUsd={k} />
        <div className="stack">
          <Reflexes orders={state.orders} />
          <Limits limits={limits} stats={stats} rejections={state.rejections} />
        </div>
      </section>

      <Thoughts thoughts={state.thoughts} now={stats.t} />

      <footer className="foot">
        <span className="num">{stats.oneWallet
          ? `Wallet ${state.wallets.engine ? shortAddress(state.wallets.engine) : 'not set'} · AI reserve ${usd((stats.aiReserveSol ?? 0) * k)}`
          : `Engine wallet ${state.wallets.engine ? shortAddress(state.wallets.engine) : 'not set'} · AI wallet ${state.wallets.ai ? shortAddress(state.wallets.ai) : 'not set'}`} · SOL {k ? usd(k) : '—'}</span>
        <span>{BRAND.name} trades with the coin’s own creator fees. Its trades are automated market making, not demand from buyers. Not financial advice.</span>
      </footer>
    </div>
  )
}
