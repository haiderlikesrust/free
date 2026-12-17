import { useEffect, useMemo, useState } from 'react'
import { Sparkles } from 'lucide-react'
import type { EngineAction, Stats, Thought } from '@/types/engine'
import { ago, clock, usd } from './format'
import { Out } from './Bits'
import { CHANGE, txUrl } from './shell'
import { Sky } from './Sky'

const VERB: Record<EngineAction['kind'], string> = { buy: 'Bought', sell: 'Sold', burn: 'Burned', claim: 'Claimed fees', pay: 'Paid the AI wallet' }
const SOURCE: Record<Thought['source'], string> = { astra: 'Astra', missed: 'No answer', fallback: 'Safe mode' }

/** Writes a thought out letter by letter the moment it arrives. Thoughts that were already there appear whole. */
function Typed({ text, animate }: { text: string; animate: boolean }) {
  const [shown, setShown] = useState(() => (animate && !window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : text.length))
  useEffect(() => {
    if (shown >= text.length) return
    // About two seconds for any length, so a long thought does not keep the reader waiting.
    const perTick = Math.max(2, Math.ceil(text.length / 110))
    const timer = window.setInterval(() => {
      setShown((n) => {
        if (n + perTick >= text.length) window.clearInterval(timer)
        return Math.min(text.length, n + perTick)
      })
    }, 18)
    return () => window.clearInterval(timer)
    // Runs once per thought: the component is remounted for each one.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const done = shown >= text.length
  return (
    <p className={`said ${done ? '' : 'typing'}`} aria-label={text}>
      <span aria-hidden="true">{text.slice(0, shown)}</span>
    </p>
  )
}

/**
 * Astra in its own words: the thought being read on the left, every earlier one on the right.
 * It follows the newest thought until the reader picks an older one.
 */
export function Mind({ thoughts, actions, stats, model, solUsd, live }: {
  thoughts: Thought[]
  actions: EngineAction[]
  stats: Stats
  model: string
  solUsd: number
  live: boolean
}) {
  const [picked, setPicked] = useState<string | null>(null)
  // Thoughts that were already on the page when it opened are not typed out again.
  const [seen] = useState(() => new Set(thoughts.map((t) => t.id)))

  const ordered = useMemo(() => [...thoughts].reverse(), [thoughts])
  const latest = ordered[0]
  const shown = (picked && ordered.find((t) => t.id === picked)) || latest
  const following = !picked || shown === latest

  // What Astra itself did right after this thought, before the next one.
  const moves = useMemo(() => {
    if (!shown) return []
    const index = thoughts.findIndex((t) => t.id === shown.id)
    const until = index >= 0 && index < thoughts.length - 1 ? thoughts[index + 1].t : Infinity
    return actions.filter((a) => a.source === 'astra' && a.t >= shown.t - 5000 && a.t < until).slice(0, 6)
  }, [shown, thoughts, actions])

  const fresh = shown ? !seen.has(shown.id) : false
  useEffect(() => {
    if (!shown) return
    // Once a thought has been on screen long enough to finish typing, it counts as read.
    const timer = window.setTimeout(() => seen.add(shown.id), 2600)
    return () => window.clearTimeout(timer)
  }, [shown, seen])

  const offline = stats.astra === 'offline'

  return (
    <section className="card mind-feed night" aria-labelledby="mind-title">
      <Sky star={[0.61, 34]} narrow={[0.86, 30]} awake={stats.thinking} burst={latest?.id} seed={21} />
      <header className="card-head">
        <h2 id="mind-title"><Sparkles size={16} aria-hidden="true" />Astra’s thinking</h2>
        <span className="hint">{offline ? 'Astra is offline: the fallback policy is deciding' : `In its own words · ${model}`}</span>
      </header>

      {!shown && <p className="empty">No thoughts yet. The first one appears here the moment Astra wakes.</p>}

      {shown && (
        <div className="mind-grid">
          <article className="thought-now" aria-live="polite">
            <div className="thought-top">
              <span className={`src ${shown.source}`}>{SOURCE[shown.source]}</span>
              <span className="num">{clock(shown.t)} · {ago(shown.t, stats.t)}</span>
              {!following && <button type="button" className="link-btn" onClick={() => setPicked(null)}>Back to the latest</button>}
            </div>
            <h3>
              {shown.stance}
              {shown.strategyChange && shown.strategyChange !== 'kept' && CHANGE[shown.strategyChange] && <em>{CHANGE[shown.strategyChange]}</em>}
            </h3>
            <Typed key={shown.id} text={shown.thinking || shown.style || 'It gave no reasoning this time.'} animate={fresh && following} />

            <dl className="facts">
              <div><dt>What woke it</dt><dd>{shown.trigger}</dd></div>
              <div><dt>What it decided</dt><dd>
                {shown.actionsPlanned} move{shown.actionsPlanned === 1 ? '' : 's'} now, {shown.ordersSet} reflex{shown.ordersSet === 1 ? '' : 'es'} left running, sleep {shown.nextWakeSec}s
              </dd></div>
              {shown.noteToSelf && <div><dt>Note to itself</dt><dd>{shown.noteToSelf}</dd></div>}
              <div><dt>Cost</dt><dd className="num">
                {shown.source === 'astra' ? `${usd(shown.costUsd)} · answered in ${(shown.latencyMs / 1000).toFixed(1)}s` : shown.source === 'missed' ? 'Nothing: no answer came, so the strategy was kept' : 'Nothing: the fallback policy is free'}
              </dd></div>
            </dl>
            {shown.error && <p className="thought-error">{shown.error}</p>}

            {moves.length > 0 && (
              <div className="did">
                <span className="label">What it did next</span>
                <ul>
                  {moves.map((move) => (
                    <li key={move.id}>
                      <i className={`dot ${move.kind}`} aria-hidden="true" />
                      <div>
                        <b>{VERB[move.kind]} <span className="num">{usd(move.sol * solUsd)}</span></b>
                        <p>{move.why}</p>
                      </div>
                      {move.sig ? <Out href={txUrl(move.sig)}>Proof</Out> : !live && <span className="sim">simulated</span>}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </article>

          <nav className="thought-list" aria-label="Earlier thoughts">
            <ul>
              {ordered.map((t) => (
                <li key={t.id}>
                  <button type="button" className={t.id === shown.id ? 'on' : ''} onClick={() => setPicked(t === latest ? null : t.id)} aria-current={t.id === shown.id}>
                    <span className="when num">{ago(t.t, stats.t)}</span>
                    <b>{t.stance}</b>
                    <span className="gist">{t.thinking || t.style}</span>
                    <span className="meta num">
                      {t.actionsPlanned} move{t.actionsPlanned === 1 ? '' : 's'} · {t.ordersSet} reflex{t.ordersSet === 1 ? '' : 'es'}
                      {t.strategyChange && t.strategyChange !== 'kept' && CHANGE[t.strategyChange] ? ` · ${CHANGE[t.strategyChange].toLowerCase()}` : ''}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </nav>
        </div>
      )}
    </section>
  )
}
