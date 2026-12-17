import { useEffect, useRef, useState } from 'react'
import type { Bar, EngineAction } from '@/types/engine'
import { X as Close } from 'lucide-react'
import { ago, clock, sol, usd } from './format'
import { Out } from './Bits'
import { txUrl } from './shell'

const TIMEFRAMES = [
  { label: '1s', sec: 1 },
  { label: '5s', sec: 5 },
  { label: '15s', sec: 15 },
  { label: '1m', sec: 60 },
  { label: '5m', sec: 300 },
]

/** Shorter, with a narrower price scale, on a phone. */
const heightFor = (width: number) => (width < 520 ? 340 : 440)
const scaleFor = (width: number) => (width < 520 ? 70 : 84)
const PAD = { top: 22, bottom: 30, left: 0 }
const VOLUME = 44
const STEP = 12
const BODY = 7
const CARD_WIDTH = 248

const UP = '#19a974'
const DOWN = '#ef6f61'
const KIND_COLOR: Record<EngineAction['kind'], string> = { buy: '#12a06a', sell: '#ee6b5b', burn: '#f0983a', claim: '#4a8cf5', pay: '#8b7fd6' }
const KIND_VERB: Record<EngineAction['kind'], string> = { buy: 'Bought', sell: 'Sold', burn: 'Burned', claim: 'Claimed fees', pay: 'Paid the AI wallet' }
const SOURCE_NAME: Record<EngineAction['source'], string> = { astra: 'Astra decided', order: 'Astra’s reflex', system: 'Engine' }

/** A dollar label with just enough decimals to tell neighbouring grid lines apart. */
function axisUsd(value: number, step: number): string {
  const unit = value >= 1e6 ? 1e6 : value >= 1e3 ? 1e3 : 1
  const suffix = unit === 1e6 ? 'M' : unit === 1e3 ? 'K' : ''
  const digits = Math.min(5, Math.max(unit === 1 ? 2 : 1, Math.ceil(-Math.log10(step / unit))))
  return `$${(value / unit).toFixed(digits)}${suffix}`
}

interface Candle { t: number; o: number; h: number; l: number; c: number; v: number; ev: number }

function build(bars: Bar[], tfMs: number, from: number): Candle[] {
  const out: Candle[] = []
  let start = bars.length
  while (start > 0 && bars[start - 1].t >= from) start -= 1
  for (let i = start; i < bars.length; i += 1) {
    const bar = bars[i]
    const t = Math.floor(bar.t / tfMs) * tfMs
    const last = out[out.length - 1]
    if (last && last.t === t) {
      last.h = Math.max(last.h, bar.h)
      last.l = Math.min(last.l, bar.l)
      last.c = bar.c
      last.v += bar.v
      last.ev += bar.ev
    } else {
      out.push({ t, o: bar.o, h: bar.h, l: bar.l, c: bar.c, v: bar.v, ev: bar.ev })
    }
  }
  return out
}

/**
 * Candles that glide: time slides left every frame and the newest candle eases toward the
 * latest price. Each move the engine makes is a small dot on its candle: point at one to
 * read why it was made, click or tap it to keep the reason open with its proof.
 */
export function LiveChart({ bars, actions, scale, solUsd, live: armed }: {
  bars: Bar[]
  actions: EngineAction[]
  /** Multiplies a token price in SOL into what the axis shows (market cap in USD). */
  scale: number
  solUsd: number
  /** Transactions are really sent, so a move has one to link to. */
  live: boolean
}) {
  const stage = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const card = useRef<HTMLDivElement>(null)
  const dots = useRef<{ id: string; x: number; y: number }[]>([])
  const pointer = useRef<{ x: number; y: number } | null>(null)
  const [width, setWidth] = useState(900)
  const [tf, setTf] = useState(5)
  const [hover, setHover] = useState<string | null>(null)
  const [pinned, setPinned] = useState<string | null>(null)
  const lit = pinned ?? hover
  const height = heightFor(width)

  // The frame loop reads the newest props from here, so it never restarts when data arrives.
  const live = useRef({ bars, actions, scale, tf, lit, pinned, width })
  useEffect(() => {
    live.current = { bars, actions, scale, tf, lit, pinned, width }
  })

  // Escape lets go of a pinned reason.
  useEffect(() => {
    if (!pinned) return
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') setPinned(null) }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [pinned])

  useEffect(() => {
    const node = stage.current
    if (!node) return
    const observer = new ResizeObserver(([entry]) => setWidth(Math.max(320, Math.floor(entry.contentRect.width))))
    observer.observe(node)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    const node = canvas.current
    const context = node?.getContext('2d')
    if (!node || !context) return
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const ease = still ? 1 : 0.16
    let frame = 0
    let shownClose = 0
    let low = 0
    let high = 0
    let started = false
    let cache: { bars: Bar[]; tf: number; bucket: number; candles: Candle[] } | null = null

    const draw = () => {
      frame = requestAnimationFrame(draw)
      const { bars: data, actions: moves, scale: k, tf: seconds, lit, pinned: held, width: w } = live.current
      const HEIGHT = heightFor(w)
      const padRight = scaleFor(w)
      const dpr = window.devicePixelRatio || 1
      if (node.width !== Math.floor(w * dpr) || node.height !== Math.floor(HEIGHT * dpr)) {
        node.width = Math.floor(w * dpr)
        node.height = Math.floor(HEIGHT * dpr)
      }
      context.setTransform(dpr, 0, 0, dpr, 0, 0)
      context.clearRect(0, 0, w, HEIGHT)
      const hoverCard = card.current
      if (!data.length || !k) {
        if (hoverCard) hoverCard.style.opacity = '0'
        return
      }

      const now = Date.now()
      const tfMs = seconds * 1000
      const plotRight = w - padRight
      const plotBottom = HEIGHT - PAD.bottom - VOLUME
      const fit = Math.ceil((plotRight - PAD.left) / STEP) + 2
      const bucket = Math.floor(now / tfMs) * tfMs
      if (!cache || cache.bars !== data || cache.tf !== seconds || cache.bucket !== bucket) {
        const candles = build(data, tfMs, bucket - fit * tfMs)
        const lastOne = candles[candles.length - 1]
        // No trade yet in the candle that just opened: draw it flat at the last price.
        if (lastOne && lastOne.t < bucket) candles.push({ t: bucket, o: lastOne.c, h: lastOne.c, l: lastOne.c, c: lastOne.c, v: 0, ev: 0 })
        cache = { bars: data, tf: seconds, bucket, candles }
        if (!candles.length) return
      }
      const candles = cache.candles
      if (!candles.length) return
      const tip = candles[candles.length - 1]
      shownClose = started ? shownClose + (tip.c - shownClose) * ease : tip.c

      // A candle enters at the right edge and glides one step left over its own lifetime.
      const X = (t: number) => plotRight - 10 - ((now - t) / tfMs) * STEP

      let min = Infinity
      let max = -Infinity
      let maxVolume = 0
      for (const c of candles) {
        if (X(c.t) < PAD.left - STEP) continue
        min = Math.min(min, c.l)
        max = Math.max(max, c.h)
        maxVolume = Math.max(maxVolume, c.v)
      }
      const room = Math.max((max - min) * 0.16, max * 0.001)
      const targetLow = min - room * 1.2
      const targetHigh = max + room * 1.2
      low = started ? low + (targetLow - low) * ease * 0.5 : targetLow
      high = started ? high + (targetHigh - high) * ease * 0.5 : targetHigh
      started = true
      const Y = (price: number) => PAD.top + ((high - price) / (high - low)) * (plotBottom - PAD.top)

      const step = ((high - low) * k) / 4

      // Hairlines and the dollar scale.
      context.font = '500 11px "Geist Mono Variable", ui-monospace, monospace'
      context.textBaseline = 'middle'
      context.textAlign = 'left'
      for (let i = 0; i < 4; i += 1) {
        const price = low + ((high - low) * (i + 0.5)) / 4
        const y = Math.round(Y(price)) + 0.5
        context.strokeStyle = '#f0efeb'
        context.lineWidth = 1
        context.beginPath()
        context.moveTo(PAD.left, y)
        context.lineTo(plotRight, y)
        context.stroke()
        context.fillStyle = '#a6a9b0'
        context.fillText(axisUsd(price * k, step), plotRight + 14, y)
      }
      context.textAlign = 'center'
      context.fillStyle = '#b3b6bc'
      const every = Math.max(1, Math.round(150 / STEP))
      for (const c of candles) {
        if (Math.round(c.t / tfMs) % every !== 0) continue
        const x = X(c.t)
        if (x > PAD.left + 30 && x < plotRight - 20) context.fillText(clock(c.t), x, HEIGHT - 12)
      }

      context.save()
      context.beginPath()
      context.rect(PAD.left, 0, plotRight - PAD.left + 2, HEIGHT)
      context.clip()

      for (const c of candles) {
        const x = X(c.t)
        if (x < PAD.left - STEP) continue
        const close = c === tip ? shownClose : c.c
        const top = Math.max(c.h, close)
        const bottom = Math.min(c.l, close)
        const color = close >= c.o ? UP : DOWN

        // Volume: everyone's in grey, the engine's own part in the accent tint.
        if (maxVolume > 0 && c.v > 0) {
          const full = (c.v / maxVolume) * (VOLUME - 10)
          const mine = (c.ev / maxVolume) * (VOLUME - 10)
          const base = HEIGHT - PAD.bottom
          context.fillStyle = '#eceae5'
          context.beginPath()
          context.roundRect(x - BODY / 2, base - full, BODY, full, 2)
          context.fill()
          if (mine > 0) {
            context.fillStyle = '#b9c0fa'
            context.beginPath()
            context.roundRect(x - BODY / 2, base - mine, BODY, mine, 2)
            context.fill()
          }
        }

        context.strokeStyle = color
        context.lineWidth = 1.4
        context.lineCap = 'round'
        context.beginPath()
        context.moveTo(x, Y(top))
        context.lineTo(x, Y(bottom))
        context.stroke()

        // A soft shadow under each body lifts the candles off the page.
        const bodyTop = Y(Math.max(c.o, close))
        const bodyHeight = Math.max(2, Math.abs(Y(c.o) - Y(close)))
        context.shadowColor = close >= c.o ? 'rgba(25, 169, 116, 0.28)' : 'rgba(239, 111, 97, 0.28)'
        context.shadowBlur = 8
        context.shadowOffsetY = 4
        context.fillStyle = color
        context.beginPath()
        context.roundRect(x - BODY / 2, bodyTop, BODY, bodyHeight, 2.5)
        context.fill()
        context.shadowColor = 'transparent'
        context.shadowBlur = 0
        context.shadowOffsetY = 0
      }

      // One small dot per engine move, on the candle it happened in.
      const positions: { id: string; x: number; y: number }[] = []
      const stacked = new Map<string, number>()
      const first = candles[0].t
      for (const move of moves) {
        const t = Math.floor(move.t / tfMs) * tfMs
        if (t < first) continue
        let candle: Candle | undefined
        for (let i = candles.length - 1; i >= 0; i -= 1) {
          if (candles[i].t <= t) { candle = candles[i]; break }
        }
        if (!candle) continue
        const x = X(candle.t)
        if (x < PAD.left + 4) continue
        const above = move.kind === 'sell'
        const key = `${candle.t}:${above ? 'a' : 'b'}`
        const n = stacked.get(key) ?? 0
        stacked.set(key, n + 1)
        const close = candle === tip ? shownClose : candle.c
        const y = above
          ? Math.max(PAD.top - 6, Y(Math.max(candle.h, close)) - 11 - n * 11)
          : Math.min(plotBottom + 14, Y(Math.min(candle.l, close)) + 11 + n * 11)
        positions.push({ id: move.id, x, y })

        const color = KIND_COLOR[move.kind]
        const age = now - move.t
        if (!still && age < 1600) {
          const p = age / 1600
          context.beginPath()
          context.arc(x, y, 5 + p * 15, 0, Math.PI * 2)
          context.fillStyle = color
          context.globalAlpha = (1 - p) * 0.3
          context.fill()
          context.globalAlpha = 1
        }
        const big = lit === move.id
        context.beginPath()
        context.arc(x, y, big ? 5 : 3.6, 0, Math.PI * 2)
        context.fillStyle = '#ffffff'
        context.fill()
        context.lineWidth = big ? 2.6 : 2.2
        context.strokeStyle = color
        context.stroke()
      }
      dots.current = positions
      context.restore()

      // The current price, pinned to the scale.
      const tipY = Y(shownClose)
      context.strokeStyle = 'rgba(23, 25, 31, 0.22)'
      context.lineWidth = 1
      context.setLineDash([2, 4])
      context.beginPath()
      context.moveTo(PAD.left, Math.round(tipY) + 0.5)
      context.lineTo(plotRight + 6, Math.round(tipY) + 0.5)
      context.stroke()
      context.setLineDash([])
      // Crosshair: where the pointer is, in dollars and time, and that candle's open/high/low/close.
      const at = pointer.current
      if (at && at.x < plotRight && at.y > PAD.top && at.y < plotBottom) {
        context.strokeStyle = 'rgba(23, 25, 31, 0.16)'
        context.lineWidth = 1
        context.setLineDash([3, 3])
        context.beginPath()
        context.moveTo(Math.round(at.x) + 0.5, PAD.top)
        context.lineTo(Math.round(at.x) + 0.5, HEIGHT - PAD.bottom)
        context.moveTo(PAD.left, Math.round(at.y) + 0.5)
        context.lineTo(plotRight + 6, Math.round(at.y) + 0.5)
        context.stroke()
        context.setLineDash([])
        context.font = '500 11px "Geist Mono Variable", ui-monospace, monospace'
        const priceText = axisUsd((high - ((at.y - PAD.top) / (plotBottom - PAD.top)) * (high - low)) * k, step / 10)
        context.textAlign = 'left'
        context.fillStyle = '#eef0fe'
        context.beginPath()
        context.roundRect(plotRight + 8, at.y - 10, context.measureText(priceText).width + 14, 20, 6)
        context.fill()
        context.fillStyle = '#3b46c4'
        context.fillText(priceText, plotRight + 15, at.y + 0.5)
        const timeText = clock(now - ((plotRight - 10 - at.x) / STEP) * tfMs)
        const timeWidth = context.measureText(timeText).width + 14
        context.fillStyle = '#eef0fe'
        context.beginPath()
        context.roundRect(at.x - timeWidth / 2, HEIGHT - 23, timeWidth, 20, 6)
        context.fill()
        context.fillStyle = '#3b46c4'
        context.textAlign = 'center'
        context.fillText(timeText, at.x, HEIGHT - 12.5)
        const under = candles.find((c) => Math.abs(X(c.t) - at.x) <= STEP / 2)
        if (under) {
          const close = under === tip ? shownClose : under.c
          context.textAlign = 'left'
          context.fillStyle = '#8c9098'
          context.fillText(`O ${axisUsd(under.o * k, step / 10)}   H ${axisUsd(Math.max(under.h, close) * k, step / 10)}   L ${axisUsd(Math.min(under.l, close) * k, step / 10)}   C ${axisUsd(close * k, step / 10)}`, PAD.left + 4, 10)
        }
      }

      const label = axisUsd(shownClose * k, step / 10)
      context.font = '600 11px "Geist Mono Variable", ui-monospace, monospace'
      context.textAlign = 'left'
      const labelWidth = context.measureText(label).width + 14
      context.fillStyle = '#17191f'
      context.beginPath()
      context.roundRect(plotRight + 8, tipY - 10, labelWidth, 20, 6)
      context.fill()
      context.fillStyle = '#ffffff'
      context.fillText(label, plotRight + 15, tipY + 0.5)

      // The reason card follows the dot being pointed at.
      if (hoverCard) {
        const at = lit ? positions.find((p) => p.id === lit) : undefined
        if (!at) {
          hoverCard.style.opacity = '0'
          hoverCard.style.pointerEvents = 'none'
        } else {
          // Only a pinned card can be clicked: a hovering one must never sit between the pointer and the chart.
          hoverCard.style.pointerEvents = held ? 'auto' : 'none'
          const height = hoverCard.offsetHeight
          const left = Math.min(Math.max(6, at.x - CARD_WIDTH / 2), w - CARD_WIDTH - 6)
          const top = at.y - 14 - height < 4 ? at.y + 14 : at.y - 14 - height
          hoverCard.style.opacity = '1'
          hoverCard.style.transform = `translate3d(${left.toFixed(1)}px, ${top.toFixed(1)}px, 0)`
        }
      }
    }

    frame = requestAnimationFrame(draw)
    return () => cancelAnimationFrame(frame)
  }, [])

  const dotNear = (event: React.MouseEvent<HTMLDivElement>, reach: number): { id: string | null; x: number; y: number } => {
    const box = event.currentTarget.getBoundingClientRect()
    const x = event.clientX - box.left
    const y = event.clientY - box.top
    let nearest: string | null = null
    let best = reach
    for (const dot of dots.current) {
      const distance = Math.hypot(dot.x - x, dot.y - y)
      if (distance < best) {
        best = distance
        nearest = dot.id
      }
    }
    return { id: nearest, x, y }
  }

  const onMove = (event: React.MouseEvent<HTMLDivElement>) => {
    const { id, x, y } = dotNear(event, 16)
    pointer.current = { x, y }
    if (id !== hover) setHover(id)
  }

  // A click or a tap pins the nearest dot's reason; anywhere else lets it go. Fingers get a wider reach.
  const onClick = (event: React.MouseEvent<HTMLDivElement>) => {
    const { id } = dotNear(event, 26)
    setPinned(id && id !== pinned ? id : null)
  }

  const ready = bars.length > 0 && scale > 0
  const hovered = lit ? actions.find((a) => a.id === lit) : undefined
  const latest = [...actions].reverse().find((a) => a.why !== 'Burned what that buy caught.')
  const lastBarTime = bars.length ? bars[bars.length - 1].t : 0

  return (
    <div className="chart-card">
      <div className="chart-head">
        <div className="segmented" role="group" aria-label="Candle size">
          {TIMEFRAMES.map((item) => (
            <button type="button" key={item.sec} className={tf === item.sec ? 'on' : ''} onClick={() => setTf(item.sec)} aria-pressed={tf === item.sec}>{item.label}</button>
          ))}
        </div>
        {latest && (
          <p className="latest" title={latest.why}>
            <i style={{ borderColor: KIND_COLOR[latest.kind] }} />
            <b>{KIND_VERB[latest.kind]} {usd(latest.sol * solUsd)}</b>
            <span>{latest.why}</span>
            <em>{ago(latest.t, lastBarTime || latest.t)}</em>
          </p>
        )}
        <div className="chart-key" aria-label="Dots on the chart are Astra's moves. Click one to read why.">
          <span><i style={{ borderColor: KIND_COLOR.buy }} />Buy</span>
          <span><i style={{ borderColor: KIND_COLOR.sell }} />Sell</span>
          <span><i style={{ borderColor: KIND_COLOR.burn }} />Burn</span>
          <span><i style={{ borderColor: KIND_COLOR.claim }} />Fee claim</span>
        </div>
      </div>
      <div className={`chart-stage ${hover ? 'pointing' : ''}`} ref={stage} style={{ height }} onMouseMove={onMove} onClick={onClick} onMouseLeave={() => { pointer.current = null; setHover(null) }}>
        <canvas ref={canvas} style={{ width, height }} aria-label="Live candlestick chart of the market cap in US dollars, with the engine's moves marked" role="img" />
        {!ready && <div className="chart-wait">Waiting for the first price from the chain…</div>}
        <div className="blip-anchor" ref={card} style={{ width: CARD_WIDTH }}>
          {hovered && (
            <div className={`blip-card ${pinned ? 'pinned' : ''}`} style={{ '--kind': KIND_COLOR[hovered.kind] } as React.CSSProperties} onClick={(event) => event.stopPropagation()}>
              <div className="blip-top">
                <i />
                <b>{KIND_VERB[hovered.kind]}</b>
                <span>{usd(hovered.sol * solUsd)} · {sol(hovered.sol)} SOL</span>
              </div>
              <p>{hovered.why}</p>
              <small>{SOURCE_NAME[hovered.source]} · {clock(hovered.t)}{!pinned && ' · click to keep open'}</small>
              {pinned && (
                <div className="blip-foot">
                  {hovered.sig ? <Out href={txUrl(hovered.sig)}>View the transaction</Out> : <span className="sim">{armed ? 'No transaction recorded' : 'Simulated, nothing was sent'}</span>}
                  <button type="button" className="icon-btn" onClick={() => setPinned(null)} aria-label="Close"><Close size={14} /></button>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
