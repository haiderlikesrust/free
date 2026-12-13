import { useEffect, useRef } from 'react'

type Star = { x: number; y: number; r: number; a: number; speed: number; phase: number; tint: 0 | 1 | 2; drift: number }

const TINTS = ['#e6ecff', '#ffc48f', '#8fb1ff'] as const
const MAX_STARS = 1500

/** A small repeatable random source, so the same sky is drawn every time and does not jump on resize. */
function random(seed: number) {
  let s = seed >>> 0
  return () => {
    s = (s + 0x6d2b79f5) >>> 0
    let t = Math.imul(s ^ (s >>> 15), 1 | s)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** Stars in a unit square: a thin scatter everywhere, and a river of dust that climbs toward Astra's star. */
function makeStars(seed: number, toX: number, toY: number): Star[] {
  const rand = random(seed)
  const bell = () => (rand() + rand() + rand() + rand() - 2) / 2
  const stars: Star[] = []
  for (let i = 0; i < MAX_STARS; i++) {
    const inRiver = rand() < 0.62
    let x = rand()
    let y = rand()
    if (inRiver) {
      // A curve from the lower left corner, bending up to the bright star.
      const t = Math.pow(rand(), 0.8)
      const u = 1 - t
      x = u * u * -0.05 + 2 * u * t * 0.42 + t * t * toX
      y = u * u * 1.08 + 2 * u * t * (toY + 0.08) + t * t * toY
      const spread = 0.05 + 0.1 * u
      x += bell() * spread * 0.7
      y += bell() * spread * 1.5
    }
    const size = Math.pow(rand(), 5)
    const pick = rand()
    stars.push({
      x, y,
      r: 0.6 + size * 1.9,
      a: 0.24 + rand() * 0.5 + size * 0.3,
      speed: 0.3 + rand() * 1.5,
      phase: rand() * Math.PI * 2,
      tint: pick < 0.09 ? 1 : pick < 0.24 ? 2 : 0,
      drift: inRiver ? 0 : 0.0006 + rand() * 0.0016,
    })
  }
  return stars
}

function glowSprite(color: string) {
  const sprite = document.createElement('canvas')
  sprite.width = sprite.height = 64
  const g = sprite.getContext('2d')!
  const fill = g.createRadialGradient(32, 32, 0, 32, 32, 32)
  fill.addColorStop(0, color)
  fill.addColorStop(0.18, color + 'b0')
  fill.addColorStop(0.5, color + '26')
  fill.addColorStop(1, color + '00')
  g.fillStyle = fill
  g.fillRect(0, 0, 64, 64)
  return sprite
}

function streakSprite() {
  const sprite = document.createElement('canvas')
  sprite.width = 256
  sprite.height = 8
  const g = sprite.getContext('2d')!
  const along = g.createLinearGradient(0, 0, 256, 0)
  along.addColorStop(0, '#cfe0ff00')
  along.addColorStop(0.5, '#ffffffff')
  along.addColorStop(1, '#cfe0ff00')
  g.fillStyle = along
  g.fillRect(0, 0, 256, 8)
  // Fade the top and bottom edges so the streak is a soft needle.
  g.globalCompositeOperation = 'destination-in'
  const across = g.createLinearGradient(0, 0, 0, 8)
  across.addColorStop(0, '#fff0')
  across.addColorStop(0.5, '#ffff')
  across.addColorStop(1, '#fff0')
  g.fillStyle = across
  g.fillRect(0, 0, 256, 8)
  return sprite
}

/**
 * The night sky behind an Astra panel. One star is Astra's: it glows steadily, brightens while Astra is
 * thinking, and flares (with a shooting star) when `burst` changes, which is when a new thought lands.
 * Decoration only: it is hidden from screen readers, stops when off screen, and holds still for reduced motion.
 */
export function Sky({ star = [0.88, 0.2], narrow, awake = false, burst, seed = 7 }: {
  /** Where Astra's star sits: each value is a share of the panel (0 to 1), or pixels when above 1. */
  star?: [number, number]
  /** Where the star sits when the panel is narrower than a phone in landscape. */
  narrow?: [number, number]
  awake?: boolean
  burst?: string | number
  seed?: number
}) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const live = useRef({ awake, burstAt: -Infinity, wake: () => {} })
  const first = useRef(true)

  useEffect(() => {
    live.current.awake = awake
    live.current.wake()
  }, [awake])

  useEffect(() => {
    if (first.current) { first.current = false; return }
    live.current.burstAt = performance.now()
    live.current.wake()
  }, [burst])

  const [wideX, wideY] = star
  const [narrowX, narrowY] = narrow ?? star
  useEffect(() => {
    const node = canvas.current
    const ctx = node?.getContext('2d')
    if (!node || !ctx) return

    const shared = live.current
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    // The star's place as a share of the panel; pixel positions are turned into shares when the panel is measured.
    let starX = Math.min(1, wideX)
    let starY = Math.min(1, wideY)
    let stars: Star[] = []
    const glows = TINTS.map(glowSprite)
    const streak = streakSprite()
    const meteorRand = random(seed + 99)

    let width = 0
    let height = 0
    let count = 0
    let frame = 0
    let last = 0
    let visible = true
    let meteor: { at: number; x: number; y: number } | null = null
    let seenBurst = shared.burstAt

    const draw = (now: number) => {
      const t = still ? 0 : now / 1000
      const dpr = node.width / Math.max(1, width)
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      ctx.clearRect(0, 0, width, height)
      ctx.globalCompositeOperation = 'lighter'

      // A faint haze along the river, so the dust reads as one band.
      ctx.globalAlpha = 0.055
      for (let i = 1; i <= 5; i++) {
        const p = i / 5.5
        const u = 1 - p
        const hx = (u * u * -0.05 + 2 * u * p * 0.42 + p * p * starX) * width
        const hy = (u * u * 1.08 + 2 * u * p * (starY + 0.08) + p * p * starY) * height
        const size = Math.max(180, height * (0.9 - 0.35 * p))
        ctx.drawImage(glows[2], hx - size / 2, hy - size / 2, size, size)
      }

      for (let i = 0; i < count; i++) {
        const s = stars[i]
        // Only the loose scatter drifts; the river stays where it is.
        const x = (s.drift ? (s.x + t * s.drift) % 1 : s.x) * width
        const y = s.y * height
        if (y < -4 || y > height + 4) continue
        const alpha = s.a * (0.62 + 0.38 * Math.sin(t * s.speed + s.phase))
        if (s.r > 1.55) {
          const size = s.r * 9
          ctx.globalAlpha = Math.min(1, alpha)
          ctx.drawImage(glows[s.tint], x - size / 2, y - size / 2, size, size)
        } else {
          ctx.globalAlpha = Math.min(1, alpha)
          ctx.fillStyle = TINTS[s.tint]
          ctx.fillRect(x - s.r / 2, y - s.r / 2, s.r, s.r)
        }
      }

      // Astra's star.
      const scale = Math.max(0.5, Math.min(1.15, Math.min(width, height * 1.6) / 520))
      const sinceBurst = (now - shared.burstAt) / 1000
      const flash = still ? 0 : sinceBurst >= 0 && sinceBurst < 4 ? Math.exp(-sinceBurst / 0.8) : 0
      const breath = still ? 0.9 : shared.awake ? 1.05 + 0.25 * Math.sin(t * 4.2) : 0.86 + 0.12 * Math.sin(t * 0.9)
      const power = breath + flash * 0.9
      const cx = starX * width
      const cy = starY * height
      const halo = 150 * scale * power
      ctx.globalAlpha = Math.min(1, 0.5 * power)
      ctx.drawImage(glows[2], cx - halo / 2, cy - halo / 2, halo, halo)
      const core = 38 * scale * power
      ctx.globalAlpha = 1
      ctx.drawImage(glows[0], cx - core / 2, cy - core / 2, core, core)
      const long = 210 * scale * power
      const short = 96 * scale * power
      const thick = 3.2 * scale
      ctx.globalAlpha = Math.min(1, 0.85 * power)
      ctx.drawImage(streak, cx - long / 2, cy - thick / 2, long, thick)
      ctx.save()
      ctx.translate(cx, cy)
      ctx.rotate(Math.PI / 2)
      ctx.drawImage(streak, -short / 2, -thick / 2, short, thick)
      ctx.restore()

      // A shooting star when a new thought lands.
      if (!still && shared.burstAt !== seenBurst) {
        seenBurst = shared.burstAt
        meteor = { at: now, x: (0.12 + meteorRand() * 0.45) * width, y: -12 }
      }
      if (meteor) {
        const age = (now - meteor.at) / 1000
        if (age > 1.1) meteor = null
        else {
          const speed = Math.max(420, width * 0.75)
          const hx = meteor.x + age * speed * 0.86
          const hy = meteor.y + age * speed * 0.5
          const tail = 150 * scale
          const fade = Math.sin(Math.min(1, age / 1.1) * Math.PI)
          const line = ctx.createLinearGradient(hx, hy, hx - tail * 0.86, hy - tail * 0.5)
          line.addColorStop(0, `rgba(255,255,255,${0.95 * fade})`)
          line.addColorStop(1, 'rgba(160,190,255,0)')
          ctx.globalAlpha = 1
          ctx.strokeStyle = line
          ctx.lineWidth = 1.6
          ctx.lineCap = 'round'
          ctx.beginPath()
          ctx.moveTo(hx, hy)
          ctx.lineTo(hx - tail * 0.86, hy - tail * 0.5)
          ctx.stroke()
        }
      }
      ctx.globalAlpha = 1
      ctx.globalCompositeOperation = 'source-over'
    }

    const tick = (now: number) => {
      frame = 0
      if (!visible) return
      // Thirty frames a second is plenty for a slow sky.
      if (now - last >= 32) { last = now; draw(now) }
      frame = requestAnimationFrame(tick)
    }
    const run = () => {
      if (still) { draw(performance.now()); return }
      if (!frame && visible) frame = requestAnimationFrame(tick)
    }
    shared.wake = run

    const fit = () => {
      const box = node.getBoundingClientRect()
      width = Math.max(1, Math.round(box.width))
      height = Math.max(1, Math.round(box.height))
      const [px, py] = width < 560 ? [narrowX, narrowY] : [wideX, wideY]
      const x = px > 1 ? px / width : px
      const y = py > 1 ? py / height : py
      if (!stars.length || Math.abs(x - starX) > 0.02 || Math.abs(y - starY) > 0.02) stars = makeStars(seed, x, y)
      starX = x
      starY = y
      const dpr = Math.min(2, window.devicePixelRatio || 1)
      node.width = Math.round(width * dpr)
      node.height = Math.round(height * dpr)
      count = Math.round(Math.max(160, Math.min(MAX_STARS, (width * height) / 760)))
      draw(performance.now())
    }
    const resize = new ResizeObserver(fit)
    resize.observe(node)
    const watch = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting
      if (visible) run()
    })
    watch.observe(node)
    fit()
    run()

    return () => {
      resize.disconnect()
      watch.disconnect()
      if (frame) cancelAnimationFrame(frame)
      shared.wake = () => {}
    }
  }, [seed, wideX, wideY, narrowX, narrowY])

  return <canvas ref={canvas} className="sky" aria-hidden="true" />
}
