import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import type {
  ActionKind,
  ActionSource,
  Bar,
  EngineAction,
  HardLimits,
  MarketTrade,
  Rejection,
  SafetyStop,
  Side,
  Snapshot,
  StandingOrder,
  Stats,
  Strategy,
  StrategyChange,
  StrategyOrder,
  StreamEvent,
  Thought,
} from '../src/types/engine.ts'
import { fallback, type Brain, type BrainResult, type Briefing, type Decision, type PlannedOrder } from './brain.ts'
import type { PumpMarket } from './pump.ts'
import type { SolPrice } from './usd.ts'

type Move = 'buy' | 'sell' | 'burn' | 'buy_and_burn'

interface Intent {
  type: Move
  sol: number
  tokens: number
  why: string
  source: ActionSource
  orderId?: string
}

export interface EngineOptions {
  armed: boolean
  coinName: string
  ticker: string
  mint: string
  model: string
  walletAddress: string
  aiWalletAddress: string
  rehearsalTankSol: number
  /** Unarmed only: notional fee income, SOL an hour. */
  rehearsalFeesSolPerHour: number
  minClaimSol: number
  claimEverySec: number
  /** Wait before the AI share is sent again after a send that failed or was never confirmed. */
  aiRetryMs?: number
  pollMs: number
  stateFile: string
}

const MIN_TRADE_SOL = 0.002
const KEEP = { bars: 7200, trades: 2000, tradesShown: 400, actions: 500, rejections: 200, thoughts: 200, notes: 8, strategies: 12 }
const AUTO_BURN = 'Burned what that buy caught.'
/** The stance fallback() gives its policy, and so the strategy its moves are filed under. */
const SAFE_MODE = 'Safe mode'
const DAY_MS = 86_400_000
/** Share of the daily AI budget that may be spent at once. The rest becomes available evenly through the day. */
const AI_BURST = 0.15
/** Missed answers in a row before Safe mode takes over. Until then the running strategy is kept. */
const MISSES_TO_SAFE_MODE = 4
const TX_FAILS_TO_PAUSE = 3
const TX_PAUSE_MS = 300_000
/** A gap between wallet and books larger than this is a transfer from outside, not network fees. */
const OUTSIDE_TRANSFER_SOL = 0.005
/** Longer than a Solana transaction can still land, so a payment is never sent on top of one in flight. */
const AI_SEND_RETRY_MS = 180_000
const HOLDERS_EVERY_MS = 300_000
/** The crash stop looks at the fall from the highest price in this window. */
const CRASH_WINDOW_SEC = 600

const id = () => randomUUID().slice(0, 8)
const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value))
const round = (value: number, digits = 4) => Number(value.toFixed(digits))
const isBuy = (move: Move) => move === 'buy' || move === 'buy_and_burn'
const sameOrder = (o: StrategyOrder) => JSON.stringify([o.when, o.pct, o.sol, o.windowSec, o.do, o.sizePct, o.cooldownSec])
const plain = (o: StrategyOrder): StrategyOrder => ({ when: o.when, pct: o.pct, sol: o.sol, windowSec: o.windowSec, do: o.do, sizePct: o.sizePct, cooldownSec: o.cooldownSec, why: o.why })

export class Engine {
  private thinking = false
  private tank = { sol: 0, tokens: 0 }
  private avgCost = 0
  private contributed = 0
  /** SOL in the wallet that is the AI's share of the fees. The tank cannot spend it. */
  private aiReserve = 0
  /** No payment to the AI wallet before this. Saved before each send, so a crash cannot pay twice. */
  private aiSendAfter = 0
  /** Own transactions being sent right now. The wallet is not compared with the books meanwhile. */
  private inFlight = 0
  /** A gap between wallet and books seen once; booked as an outside transfer if seen again. */
  private pendingGap: number | null = null
  private stance = 'Waking up'
  private style = ''
  private pendingFees = 0
  private nextWakeAt = 0
  /** True when the next thought was pushed back by the day's AI budget. */
  private paced = false
  private wakeReason: string | null = null
  private lastRehearsalFeeAt = 0
  private lastThoughtAt = 0
  private lastTraderTradeAt = Date.now()
  private lastOwnTrade: { side: Side; price: number; t: number } | null = null
  private ownTradeLog: { t: number; sol: number; side?: Side }[] = []
  private lastBalanceAt = 0
  private lastClaimCheckAt = 0
  private funded = false

  private bars: Bar[] = []
  private trades: MarketTrade[] = []
  private actions: EngineAction[] = []
  private rejections: Rejection[] = []
  private orders: StandingOrder[] = []
  private thoughts: Thought[] = []
  private notes: string[] = []

  /** Astra's playbook: every strategy it has invented, and which one is running. */
  private strategies: Strategy[] = []
  private activeStrategyId: string | null = null
  /** Where the running strategy's clock and result were last settled. */
  private strategyMark = { t: 0, trading: 0 }
  private wakeMovePct = 6

  /** Astra's answers: how many it has missed in a row, and whether Safe mode has taken over. */
  private misses = 0
  private safeMode = false

  // Safety stops. Each trips and lifts on its own.
  private lastPollAt = 0
  private txFailures = 0
  private txPauseUntil = 0
  private crashUntil = 0
  private crashDetail = ''
  private day = { date: '', startTrading: 0, peakValue: 0 }
  private lossStopDate = ''
  private announced = new Map<SafetyStop['key'], string>()

  private holders: { top10Pct: number; largestPct: number; poolPct: number; ownPct: number; t: number } | null = null
  private holdersNextAt = 0

  private totals = {
    feesClaimed: 0,
    feesToEngine: 0,
    feesToAi: 0,
    aiSent: 0,
    burnedTokens: 0,
    burnedSol: 0,
    engineVolume: 0,
    traderVolume: 0,
    aiSpend: 0,
    aiCalls: 0,
    aiDay: '',
    aiSpendDay: 0,
  }

  private readonly listeners = new Set<(event: StreamEvent) => void>()
  /** Engine transactions go one at a time. */
  private queue: Promise<void> = Promise.resolve()
  private ticking = false
  private timers: NodeJS.Timeout[] = []
  private stopped = false
  private lastTickAt = Date.now()

  constructor(
    private readonly market: PumpMarket,
    private readonly brain: Brain,
    private readonly solPrice: SolPrice,
    private readonly limits: HardLimits,
    private readonly o: EngineOptions,
  ) {}

  // ---- lifecycle ------------------------------------------------------------

  async start(): Promise<void> {
    const fresh = !this.load()
    this.loadMarket()
    if (this.o.armed) {
      if (fresh) {
        // First run with this wallet: whatever it already holds is the starting tank, not a profit.
        this.tank = await this.market.balances()
        this.lastBalanceAt = Date.now()
        this.contributed = this.tankValue
        if (this.tank.tokens > 0) this.avgCost = this.market.price
      } else {
        await this.refreshBalances()
      }
    } else if (this.contributed === 0 && this.o.rehearsalTankSol > 0) {
      this.tank.sol = this.o.rehearsalTankSol
      this.contributed = this.o.rehearsalTankSol
    }
    // A restart is not a free thought: the first one waits for the day's AI budget like any other.
    this.nextWakeAt = Date.now() + Math.max(3000, this.thoughtWaitMs(Date.now()))
    this.paced = this.nextWakeAt - Date.now() > 3000
    this.lastTickAt = Date.now()
    this.timers = [setInterval(() => void this.tick(), this.o.pollMs), setInterval(() => this.save(), 15_000)]
  }

  /** True while the loop keeps turning. The health check reads it. */
  get alive(): boolean {
    return !this.stopped && Date.now() - this.lastTickAt < Math.max(60_000, this.o.pollMs * 20)
  }

  /**
   * Stops for good, to hand the engine to another server: no new move starts, the transaction in
   * flight gets a moment to land, and the state is saved for the next owner to read.
   */
  async stop(graceMs = 8000): Promise<void> {
    this.stopped = true
    for (const timer of this.timers) clearInterval(timer)
    await Promise.race([this.queue, new Promise((resolve) => setTimeout(resolve, graceMs))])
    this.save()
  }

  subscribe(listener: (event: StreamEvent) => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  private emit(event: StreamEvent): void {
    for (const listener of this.listeners) listener(event)
  }

  // ---- the loop -------------------------------------------------------------

  private async tick(): Promise<void> {
    if (this.ticking || this.stopped) return
    this.ticking = true
    this.lastTickAt = Date.now()
    try {
      const deltas = await this.market.poll()
      const now = Date.now()
      this.lastPollAt = now
      for (const delta of deltas) {
        this.lastTraderTradeAt = now
        this.totals.traderVolume += delta.sol
        this.recordTrade({ id: id(), t: now, side: delta.side, sol: delta.sol, tokens: delta.tokens, price: delta.price, actor: 'trader' })
      }
      this.touchBar(now)

      if (this.o.armed && this.inFlight === 0 && now - this.lastBalanceAt > 5000) await this.refreshBalances()
      if (now - this.lastClaimCheckAt > this.o.claimEverySec * 1000) {
        this.lastClaimCheckAt = now
        void this.checkFees()
      }
      if (now >= this.holdersNextAt) void this.refreshHolders(now)
      this.rehearsalFees(now)

      this.watchStops(now)
      this.runStandingOrders(now)
      this.maybeThink(now)
      this.emit({ type: 'stats', stats: this.stats() })
    } catch (error) {
      console.error('[engine] tick failed:', error instanceof Error ? error.message : error)
      // A failed read leaves the price stale; the page should see the stop that follows.
      this.watchStops(Date.now())
      this.emit({ type: 'stats', stats: this.stats() })
    } finally {
      this.ticking = false
    }
  }

  /**
   * Reads the wallet and squares it with the books. The tank is the wallet minus the AI reserve.
   * A small gap is network fees. A larger one is SOL that moved without the engine: the owner
   * topping the wallet up, or taking SOL out to pay for the AI. It is booked only when two readings
   * in a row agree, so a lagging RPC node is never mistaken for a transfer.
   */
  private async refreshBalances(): Promise<void> {
    this.lastBalanceAt = Date.now()
    const wallet = await this.market.balances()
    this.tank.tokens = wallet.tokens
    const gap = wallet.sol - (this.tank.sol + this.aiReserve)
    if (Math.abs(gap) < OUTSIDE_TRANSFER_SOL) {
      this.tank.sol = Math.max(0, wallet.sol - this.aiReserve)
      this.pendingGap = null
      return
    }
    if (this.inFlight > 0) {
      this.pendingGap = null
      return
    }
    if (this.pendingGap === null || Math.abs(this.pendingGap - gap) > OUTSIDE_TRANSFER_SOL) {
      this.pendingGap = gap
      return
    }
    this.pendingGap = null
    if (gap > 0) {
      this.contributed += gap
      console.log(`[engine] ${round(gap, 4)} SOL arrived in the wallet from outside: added to the tank`)
    } else {
      // SOL taken out comes off the AI reserve first: that is what the reserve is for.
      const fromReserve = Math.min(this.aiReserve, -gap)
      this.aiReserve -= fromReserve
      this.contributed -= -gap - fromReserve
      console.log(`[engine] ${round(-gap, 4)} SOL left the wallet from outside: ${round(fromReserve, 4)} off the AI reserve, the rest off the tank`)
    }
    this.tank.sol = Math.max(0, wallet.sol - this.aiReserve)
  }

  private async refreshHolders(now: number): Promise<void> {
    this.holdersNextAt = now + HOLDERS_EVERY_MS
    const read = await this.market.holders()
    if (read) this.holders = { ...read, t: Date.now() }
    // An RPC that refuses the holder list is asked again only twice an hour.
    else this.holdersNextAt = now + HOLDERS_EVERY_MS * 6
  }

  private touchBar(now: number): void {
    const price = this.market.price
    if (!price) return
    const second = Math.floor(now / 1000) * 1000
    const last = this.bars[this.bars.length - 1]
    if (last && last.t === second) {
      last.h = Math.max(last.h, price)
      last.l = Math.min(last.l, price)
      last.c = price
      this.emit({ type: 'bar', bar: last })
      return
    }
    // After a long pause (a restart) the new bar opens at the current price, not at a stale close.
    const open = last && second - last.t <= 60_000 ? last.c : price
    const bar: Bar = { t: second, o: open, h: Math.max(open, price), l: Math.min(open, price), c: price, v: 0, ev: 0 }
    this.bars.push(bar)
    if (this.bars.length > KEEP.bars) this.bars.splice(0, this.bars.length - KEEP.bars)
    this.emit({ type: 'bar', bar })
  }

  private recordTrade(trade: MarketTrade): void {
    this.trades.push(trade)
    if (this.trades.length > KEEP.trades) this.trades.shift()
    this.touchBar(trade.t)
    const bar = this.bars[this.bars.length - 1]
    if (bar) {
      bar.v += trade.sol
      if (trade.actor === 'engine') bar.ev += trade.sol
    }
    this.emit({ type: 'trade', trade })
  }

  // ---- reading the tape -----------------------------------------------------

  /** Price change in percent over the last `sec` seconds; 0 until there is that much history. */
  private changePct(sec: number): number {
    const price = this.market.price
    const target = Date.now() - sec * 1000
    if (!this.bars.length || this.bars[0].t > target) return 0
    for (let i = this.bars.length - 1; i >= 0; i -= 1) {
      if (this.bars[i].t <= target) return (price / this.bars[i].c - 1) * 100
    }
    return 0
  }

  /** The highest and lowest price over the last `sec` seconds, from whatever history there is. */
  private range(sec: number): { high: number; low: number } {
    const price = this.market.price
    const from = Date.now() - sec * 1000
    let high = price
    let low = price
    for (let i = this.bars.length - 1; i >= 0 && this.bars[i].t >= from; i -= 1) {
      high = Math.max(high, this.bars[i].h)
      low = Math.min(low, this.bars[i].l)
    }
    return { high, low }
  }

  /** The price at a past moment; null when the engine was not watching then. */
  private priceAt(t: number): number | null {
    let low = 0
    let high = this.bars.length - 1
    let found = -1
    while (low <= high) {
      const mid = (low + high) >> 1
      if (this.bars[mid].t <= t) {
        found = mid
        low = mid + 1
      } else {
        high = mid - 1
      }
    }
    if (found < 0 || t - this.bars[found].t > 60_000) return null
    return this.bars[found].c
  }

  /** What the price did `sec` seconds after one of the engine's moves, in percent; null until that moment has passed. */
  private moveAfter(action: EngineAction, sec: number, now: number): number | null {
    const at = action.t + sec * 1000
    if (at > now || !action.price) return null
    const then = this.priceAt(at)
    return then === null ? null : round((then / action.price - 1) * 100, 2)
  }

  /** Other traders' buys and sells over the last `sec` seconds. */
  private flow(sec: number, now: number): { buys: number; sells: number; count: number; biggestBuy: number; biggestSell: number } {
    const from = now - sec * 1000
    const out = { buys: 0, sells: 0, count: 0, biggestBuy: 0, biggestSell: 0 }
    for (let i = this.trades.length - 1; i >= 0 && this.trades[i].t >= from; i -= 1) {
      const trade = this.trades[i]
      if (trade.actor !== 'trader') continue
      out.count += 1
      if (trade.side === 'buy') {
        out.buys += trade.sol
        out.biggestBuy = Math.max(out.biggestBuy, trade.sol)
      } else {
        out.sells += trade.sol
        out.biggestSell = Math.max(out.biggestSell, trade.sol)
      }
    }
    return out
  }

  // ---- the tank -------------------------------------------------------------

  private get tankValue(): number {
    return this.tank.sol + this.tank.tokens * this.market.price
  }

  /** SOL above the network-fee reserve. All of it is Astra's to spend. */
  private get spendable(): number {
    return Math.max(0, this.tank.sol - this.limits.reserveSol)
  }

  /** What trading did to the tank: fee income added it, burns spent it on purpose, the rest is trading. */
  private get trading(): number {
    return this.tankValue - this.contributed + this.totals.burnedSol
  }

  // ---- safety stops ---------------------------------------------------------

  /** Trips the stops that depend on the market and the day's result, and reports each one once. */
  private watchStops(now: number): void {
    const L = this.limits
    if (this.market.price) {
      if (L.crashPausePct > 0) {
        const { high } = this.range(CRASH_WINDOW_SEC)
        const fall = high > 0 ? (1 - this.market.price / high) * 100 : 0
        if (fall >= L.crashPausePct) {
          this.crashUntil = now + L.crashPauseSec * 1000
          this.crashDetail = `The price fell ${fall.toFixed(0)}% from its ${CRASH_WINDOW_SEC / 60}-minute high. Buying is paused so the tank is not poured into a collapse.`
        }
      }
      const date = new Date(now).toISOString().slice(0, 10)
      if (this.day.date !== date) this.day = { date, startTrading: this.trading, peakValue: this.tankValue }
      this.day.peakValue = Math.max(this.day.peakValue, this.tankValue)
      if (L.dailyLossPct > 0 && this.day.peakValue > 0) {
        const lostPct = (-(this.trading - this.day.startTrading) / this.day.peakValue) * 100
        if (lostPct >= L.dailyLossPct) this.lossStopDate = date
      }
    }

    const active = this.stops(now)
    for (const stop of active) {
      if (this.announced.has(stop.key)) continue
      this.announced.set(stop.key, stop.title)
      this.reject('system', stop.key === 'crash' ? 'keep buying' : stop.key === 'loss' ? 'keep buying to hold' : 'keep trading', stop.title, stop.detail)
      // Astra should know as soon as its budget allows.
      this.wakeReason = `A safety stop tripped: ${stop.title}`
      this.nextWakeAt = Math.min(this.nextWakeAt, now + 1000)
    }
    for (const [key, title] of [...this.announced]) {
      if (active.some((stop) => stop.key === key)) continue
      this.announced.delete(key)
      // It was asleep because it could not act. Now it can, so it does not sleep on until its alarm.
      // A short gap in the market data is not worth a thought of its own.
      if (key === 'stale') continue
      this.wakeReason = `A safety stop lifted: ${title}`
      this.nextWakeAt = Math.min(this.nextWakeAt, now + Math.max(1000, this.thoughtWaitMs(now)))
    }
  }

  /** The stops tripped right now. */
  private stops(now: number): SafetyStop[] {
    const L = this.limits
    const out: SafetyStop[] = []
    const staleAfter = Math.max(30_000, this.o.pollMs * 10)
    if (this.lastPollAt && now - this.lastPollAt > staleAfter) {
      out.push({ key: 'stale', title: 'Stale market data', detail: `No fresh price for ${Math.round((now - this.lastPollAt) / 1000)}s, so nothing is traded until one arrives.`, blocks: 'every move', until: null })
    }
    if (now < this.txPauseUntil) {
      out.push({ key: 'failures', title: 'Failing transactions', detail: `${TX_FAILS_TO_PAUSE} transactions failed in a row, so it stopped sending for ${TX_PAUSE_MS / 60_000} minutes.`, blocks: 'every move', until: this.txPauseUntil })
    }
    if (now < this.crashUntil) out.push({ key: 'crash', title: 'Crash stop', detail: this.crashDetail, blocks: 'buying', until: this.crashUntil })
    if (this.lossStopDate && this.lossStopDate === new Date(now).toISOString().slice(0, 10)) {
      out.push({ key: 'loss', title: 'Daily loss stop', detail: `Trading lost more than ${L.dailyLossPct}% of the tank today. It can still sell, burn, and buy to burn; buying to hold is off until tomorrow (UTC).`, blocks: 'buying to hold', until: (Math.floor(now / DAY_MS) + 1) * DAY_MS })
    }
    return out
  }

  private stopFor(move: Move, now: number): SafetyStop | null {
    for (const stop of this.stops(now)) {
      if (stop.key === 'stale' || stop.key === 'failures') return stop
      if (stop.key === 'crash' && isBuy(move)) return stop
      if (stop.key === 'loss' && move === 'buy') return stop
    }
    return null
  }

  /** Selling at this price would return less than the tokens cost, once the trade fee is paid. */
  private sellLoses(price: number): boolean {
    return this.limits.noSellBelowCost && this.avgCost > 0 && price * (1 - this.market.feePct / 100) < this.avgCost
  }

  /** Why a move cannot go through this second, in a few words; null when it can. */
  private blocked(move: Move, now: number): string | null {
    const stop = this.stopFor(move, now)
    if (stop) return `${stop.title.toLowerCase()}`
    const price = this.market.price
    if (isBuy(move)) return this.spendable < MIN_TRADE_SOL ? 'nothing to spend until fees arrive' : null
    if (this.tank.tokens * price < (move === 'burn' ? 1e-6 : MIN_TRADE_SOL)) return 'no tokens held'
    if (move === 'sell' && this.sellLoses(price)) return 'the price is under its cost after the fee'
    return null
  }

  // ---- strategies -----------------------------------------------------------

  /** Adds the time and the trading result since the last mark to the running strategy. */
  private settleStrategy(): void {
    const now = Date.now()
    const trading = this.trading
    const active = this.strategies.find((s) => s.id === this.activeStrategyId)
    if (active && this.strategyMark.t && this.market.price) {
      active.activeSec += (now - this.strategyMark.t) / 1000
      active.pnlSol += trading - this.strategyMark.trading
    }
    if (this.market.price) this.strategyMark = { t: now, trading }
  }

  private strategyView(): Strategy[] {
    this.settleStrategy()
    return this.strategies.map((s) => ({ ...s, active: s.id === this.activeStrategyId, activeSec: Math.round(s.activeSec), pnlSol: round(s.pnlSol, 6), burnedSol: round(s.burnedSol ?? 0, 6) }))
  }

  /**
   * Makes the strategy Astra named the running one: a new name is saved as a new strategy, a
   * saved name is switched to (as saved, or with the orders it just returned). Sets the reflexes.
   */
  private applyStrategy(decision: Decision, source: 'astra' | 'fallback'): StrategyChange {
    this.settleStrategy()
    if (source === 'fallback') {
      this.activeStrategyId = null
      this.setOrders(decision.standing_orders)
      this.emit({ type: 'strategies', strategies: this.strategyView() })
      return 'none'
    }
    const now = Date.now()
    const key = decision.stance.trim().toLowerCase()
    let saved = this.strategies.find((s) => s.name.trim().toLowerCase() === key)
    const wasRunning = saved !== undefined && saved.id === this.activeStrategyId
    const reuse = decision.reuse_saved && saved !== undefined
    if (decision.reuse_saved && !saved) {
      this.reject('astra', `run the saved strategy "${decision.stance}"`, 'Unknown strategy', 'Nothing in the playbook has that name, so it was saved as a new strategy.')
    }

    this.setOrders(reuse && saved
      ? saved.orders.map((o) => ({ when: o.when, pct: o.pct, sol: o.sol, window_sec: o.windowSec, do: o.do, size_pct: o.sizePct, cooldown_sec: o.cooldownSec, why: o.why }))
      : decision.standing_orders)
    const orders = this.orders.map(plain)

    let change: StrategyChange
    if (!saved) {
      saved = { id: id(), name: decision.stance, description: decision.style, orders, createdAt: now, lastUsedAt: now, timesUsed: 0, activeSec: 0, moves: 0, pnlSol: 0, burnedSol: 0, active: true }
      this.strategies.push(saved)
      change = 'new'
    } else {
      const same = saved.orders.length === orders.length && saved.orders.every((o, i) => sameOrder(o) === sameOrder(orders[i]))
      change = !wasRunning ? 'switched' : same ? 'kept' : 'revised'
      saved.orders = orders
      if (!reuse && decision.style) saved.description = decision.style
    }
    if (!wasRunning) saved.timesUsed += 1
    saved.lastUsedAt = now
    this.activeStrategyId = saved.id

    // The playbook stays short: the strategy left unused the longest goes first.
    while (this.strategies.length > KEEP.strategies) {
      const oldest = this.strategies.filter((s) => s.id !== this.activeStrategyId).sort((a, b) => a.lastUsedAt - b.lastUsedAt)[0]
      this.strategies = this.strategies.filter((s) => s !== oldest)
    }
    this.emit({ type: 'strategies', strategies: this.strategyView() })
    return change
  }

  // ---- fees -----------------------------------------------------------------

  private async checkFees(): Promise<void> {
    try {
      this.pendingFees = await this.market.pendingFees()
      if (!this.o.armed) return
      if (this.pendingFees < this.o.minClaimSol) return this.payAi()
      const pending = this.pendingFees
      this.queue = this.queue.then(async () => {
        if (this.stopped) return
        this.inFlight += 1
        try {
          const claimed = await this.market.claimFees(pending)
          if (!claimed) return
          this.pendingFees = 0
          this.totals.feesClaimed += claimed.engineSol + claimed.aiSol
          this.totals.feesToEngine += claimed.engineSol
          this.totals.feesToAi += claimed.aiSol
          this.contributed += claimed.engineSol
          this.tank.sol += claimed.engineSol
          if (this.holdsAiShare) this.aiReserve += claimed.aiSol
          await this.refreshBalances()
          this.recordAction('claim', 'system', claimed.engineSol + claimed.aiSol, 0,
            `Claimed ${round(claimed.engineSol + claimed.aiSol, 3)} SOL of creator fees: ${round(claimed.engineSol, 3)} to the tank, ${round(claimed.aiSol, 3)} ${this.holdsAiShare ? 'set aside for the AI' : 'to the AI wallet'}.`,
            claimed.sig)
        } finally {
          this.inFlight -= 1
        }
      }).catch((error) => this.reject('system', 'claim creator fees', 'Transaction failed', error instanceof Error ? error.message : String(error)))
      this.payAi()
    } catch (error) {
      console.error('[engine] fee check failed:', error instanceof Error ? error.message : error)
    }
  }

  /** The AI share waits in the engine wallet: for good with one wallet, until it is sent with two. */
  private get holdsAiShare(): boolean {
    return this.market.oneWallet || this.limits.aiSendAtSol > 0
  }

  /**
   * Two wallets: sends the AI share to the AI wallet once enough of it has built up. A send that
   * could not be confirmed may still have landed. If it did, the wallet reading finds the SOL gone
   * and takes it off the reserve; until that had time to happen, nothing is sent again.
   */
  private payAi(): void {
    const at = this.limits.aiSendAtSol
    const due = () => this.o.armed && !this.stopped && at > 0 && this.aiReserve >= at - 1e-9 && Date.now() >= this.aiSendAfter && this.pendingGap === null
    this.queue = this.queue.then(async () => {
      if (!due()) return
      this.inFlight += 1
      try {
        const amount = this.aiReserve
        this.aiSendAfter = Date.now() + (this.o.aiRetryMs ?? AI_SEND_RETRY_MS)
        // Not written down means not sent: after a crash the books could not tell it was paid.
        if (!this.save()) throw new Error('the state file could not be saved, so nothing was sent')
        const sig = await this.market.sendAiShare(amount)
        if (sig === null) return
        this.aiReserve -= amount
        this.totals.aiSent += amount
        this.aiSendAfter = 0
        this.save()
        this.recordAction('pay', 'system', amount, 0, `The AI’s ${this.limits.aiSharePct}% of the fees had reached ${round(amount, 3)} SOL, so it was sent to the AI wallet.`, sig)
        await this.refreshBalances()
      } finally {
        this.inFlight -= 1
      }
    }).catch((error) => this.reject('system', 'send the AI share to its wallet', 'Transaction failed', error instanceof Error ? error.message : String(error)))
  }

  /**
   * Unarmed only: a notional trickle of fees, so a rehearsal with an open budget does not end the
   * first time Astra spends the tank. Nothing is claimed and nothing is sent.
   */
  private rehearsalFees(now: number): void {
    if (this.o.armed || this.o.rehearsalFeesSolPerHour <= 0) return
    if (!this.lastRehearsalFeeAt) this.lastRehearsalFeeAt = now
    if (now - this.lastRehearsalFeeAt < 300_000) return
    this.lastRehearsalFeeAt = now
    const total = this.o.rehearsalFeesSolPerHour / 12
    const toAi = (total * this.limits.aiSharePct) / 100
    this.tank.sol += total - toAi
    this.contributed += total - toAi
    this.totals.feesClaimed += total
    this.totals.feesToEngine += total - toAi
    this.totals.feesToAi += toAi
    if (this.holdsAiShare) this.aiReserve += toAi
    this.recordAction('claim', 'system', total, 0, `Rehearsal: ${round(total, 3)} SOL of notional creator fees, ${round(total - toAi, 3)} to the tank. Nothing was claimed on chain.`, '')
  }

  // ---- standing orders ------------------------------------------------------

  /** What set a reflex off, as a sentence for the chart; null when its trigger has not happened. */
  private triggered(order: StandingOrder, now: number): string | null {
    const price = this.market.price
    switch (order.when) {
      case 'quiet': {
        const idle = (now - this.lastTraderTradeAt) / 1000
        return idle >= order.windowSec ? `Nobody traded for ${Math.round(idle)}s.` : null
      }
      case 'drop':
      case 'rise': {
        const change = this.changePct(order.windowSec)
        if (order.when === 'drop' ? change > -order.pct : change < order.pct) return null
        return `Price ${change < 0 ? 'fell' : 'rose'} ${Math.abs(change).toFixed(1)}% in ${order.windowSec}s.`
      }
      case 'below_cost':
      case 'above_cost': {
        if (!(this.avgCost > 0) || this.tank.tokens * price < MIN_TRADE_SOL) return null
        const gap = (price / this.avgCost - 1) * 100
        if (order.when === 'below_cost' ? gap > -order.pct : gap < order.pct) return null
        return `Price is ${Math.abs(gap).toFixed(1)}% ${gap < 0 ? 'under' : 'over'} my cost.`
      }
      case 'big_sell':
      case 'big_buy': {
        const side: Side = order.when === 'big_sell' ? 'sell' : 'buy'
        // Only a trade that landed after the order was set, after it last fired, and just now.
        const since = Math.max(order.setAt, order.lastFiredAt ?? 0, now - 15_000)
        for (let i = this.trades.length - 1; i >= 0 && this.trades[i].t > since; i -= 1) {
          const trade = this.trades[i]
          if (trade.actor === 'trader' && trade.side === side && trade.sol >= order.sol) {
            return `A trader ${side === 'sell' ? 'sold' : 'bought'} ${trade.sol.toFixed(2)} SOL at once.`
          }
        }
        return null
      }
      case 'volume_spike': {
        const { buys, sells } = this.flow(order.windowSec, now)
        return buys + sells >= order.sol ? `Traders did ${(buys + sells).toFixed(1)} SOL of volume in ${order.windowSec}s.` : null
      }
    }
  }

  private runStandingOrders(now: number): void {
    const price = this.market.price
    if (!price) return
    let changed = false
    for (const order of this.orders) {
      // A reflex that cannot act right now waits quietly instead of filling the log with refusals.
      const waiting = this.blocked(order.do, now)
      if (waiting !== order.waiting) {
        order.waiting = waiting
        changed = true
      }
      if (waiting) continue
      if (order.lastFiredAt && now - order.lastFiredAt < order.cooldownSec * 1000) continue
      const saw = this.triggered(order, now)
      if (!saw) continue
      order.lastFiredAt = now
      const share = order.sizePct / 100
      let sol = 0
      let tokens = 0
      if (isBuy(order.do)) {
        sol = Math.min(this.spendable, Math.max(MIN_TRADE_SOL, share * this.spendable))
      } else {
        tokens = share * this.tank.tokens
        if (order.do === 'sell') tokens = Math.min(this.tank.tokens, Math.max(MIN_TRADE_SOL / price, tokens))
      }
      this.enqueue({ type: order.do, sol, tokens, why: `${saw} ${order.why}`.trim(), source: 'order', orderId: order.id })
    }
    if (changed) this.emit({ type: 'orders', orders: this.orders })
  }

  private setOrders(planned: PlannedOrder[]): void {
    const next: StandingOrder[] = []
    const now = Date.now()
    for (const p of planned) {
      if (next.length >= this.limits.maxStandingOrders) {
        this.reject('astra', 'set a standing order', 'Standing order count', `At most ${this.limits.maxStandingOrders} at a time.`)
        break
      }
      if (p.when === 'quiet' && p.do === 'sell') {
        this.reject('astra', 'set a quiet-market sell order', 'Quiet orders never sell', 'A quiet chart may get a one-way buy or a burn, never a sell.')
        continue
      }
      const byPct = p.when === 'drop' || p.when === 'rise' || p.when === 'below_cost' || p.when === 'above_cost'
      const bySol = p.when === 'big_sell' || p.when === 'big_buy' || p.when === 'volume_spike'
      const byWindow = p.when === 'drop' || p.when === 'rise' || p.when === 'quiet' || p.when === 'volume_spike'
      // A level trigger stays true for as long as the price sits there, so it rests longer between moves.
      const minRest = p.when === 'quiet' ? 60 : p.when === 'below_cost' || p.when === 'above_cost' ? 30 : 10
      const order: StrategyOrder = {
        when: p.when,
        do: p.do,
        pct: byPct ? round(clamp(p.pct, p.when === 'drop' || p.when === 'rise' ? 0.3 : 0.1, 90), 2) : 0,
        sol: bySol ? round(Math.max(p.when === 'volume_spike' ? 0.05 : 0.01, p.sol), 3) : 0,
        windowSec: byWindow ? Math.round(clamp(p.window_sec, p.when === 'quiet' ? 60 : 5, 3600)) : 0,
        sizePct: round(clamp(p.size_pct, 0.1, 100), 2),
        cooldownSec: Math.round(clamp(p.cooldown_sec, minRest, 86_400)),
        why: p.why,
      }
      // An order returned unchanged is the same order: it keeps its count and its rest.
      const kept = this.orders.find((old) => sameOrder(old) === sameOrder(order) && !next.some((n) => n.id === old.id))
      next.push(kept
        ? { ...kept, why: order.why }
        : { ...order, id: id(), setAt: now, fired: 0, lastFiredAt: null, waiting: null })
    }
    this.orders = next
    this.emit({ type: 'orders', orders: this.orders })
  }

  // ---- rules and execution --------------------------------------------------

  private enqueue(intent: Intent): void {
    if (this.stopped) return
    this.queue = this.queue.then(async () => {
      this.inFlight += 1
      try {
        await this.execute(intent)
      } finally {
        this.inFlight -= 1
      }
    }).catch((error) => {
      this.reject(intent.source, describe(intent), 'Transaction failed', error instanceof Error ? error.message : String(error))
      this.txFailures += 1
      if (this.txFailures >= TX_FAILS_TO_PAUSE) {
        this.txFailures = 0
        this.txPauseUntil = Date.now() + TX_PAUSE_MS
      }
    })
  }

  private reject(source: ActionSource, attempted: string, rule: string, detail: string): void {
    const rejection: Rejection = { id: id(), t: Date.now(), source, attempted, rule, detail }
    this.rejections.push(rejection)
    if (this.rejections.length > KEEP.rejections) this.rejections.shift()
    this.emit({ type: 'reject', rejection })
  }

  private recordAction(kind: ActionKind, source: ActionSource, sol: number, tokens: number, why: string, sig: string, extra: { orderId?: string; andBurn?: boolean } = {}): void {
    const running = this.strategies.find((s) => s.id === this.activeStrategyId)
    const action: EngineAction = {
      id: id(), t: Date.now(), kind, source, sol: round(sol, 6), tokens: Math.round(tokens), price: this.market.price, why,
      sig: sig || undefined, orderId: extra.orderId, strategy: source === 'system' ? undefined : running?.name ?? this.stance, andBurn: extra.andBurn || undefined,
    }
    this.actions.push(action)
    if (this.actions.length > KEEP.actions) this.actions.shift()
    this.emit({ type: 'action', action })
    this.txFailures = 0
    if (running && source !== 'system') {
      if (kind === 'burn') running.burnedSol += sol
      if (why !== AUTO_BURN) running.moves += 1
      this.emit({ type: 'strategies', strategies: this.strategyView() })
    }
  }

  /** No trading against itself, and no burst of trades. True when the trade may go on. */
  private tradeGate(intent: Intent, side: Side): boolean {
    const now = Date.now()
    const price = this.market.price
    const L = this.limits
    const what = describe(intent)

    const last = this.lastOwnTrade
    if (last && last.side !== side && now - last.t < L.reversalWindowSec * 1000) {
      const moved = (price / last.price - 1) * 100
      const enough = side === 'sell' ? moved >= L.minReversalPct : moved <= -L.minReversalPct
      if (!enough) {
        this.reject(intent.source, what, 'No round trips',
          `It ${last.side === 'buy' ? 'bought' : 'sold'} ${Math.round((now - last.t) / 1000)}s ago and the price has moved ${moved.toFixed(2)}% since; the opposite trade needs ${L.minReversalPct}%.`)
        return false
      }
    }

    this.ownTradeLog = this.ownTradeLog.filter((entry) => now - entry.t < 3_600_000)
    const lastMinute = this.ownTradeLog.filter((entry) => now - entry.t < 60_000).length
    if (lastMinute >= L.maxTradesPerMin) {
      this.reject(intent.source, what, 'Trade rate', `${lastMinute} trades in the last minute; the cap is ${L.maxTradesPerMin}.`)
      return false
    }
    return true
  }

  private soldLastHour(now: number): number {
    return this.ownTradeLog.reduce((sum, entry) => (entry.side === 'sell' && now - entry.t < 3_600_000 ? sum + entry.sol : sum), 0)
  }

  private async execute(intent: Intent): Promise<void> {
    const price = this.market.price
    if (!price || this.stopped) return
    const L = this.limits
    const now = Date.now()
    const what = describe(intent)
    const cut = (rule: string, from: number, to: number, unit: string) =>
      this.reject(intent.source, what, `${rule} (cut)`, `Cut from ${from.toFixed(4)} to ${to.toFixed(4)} ${unit}.`)

    const stop = this.stopFor(intent.type, now)
    if (stop) return this.reject(intent.source, what, stop.title, stop.detail)

    // Burning has no size limit: it may destroy everything the tank holds.
    if (intent.type === 'burn') {
      const tokens = Math.min(intent.tokens, this.tank.tokens)
      if (tokens * price < 1e-6) return this.reject(intent.source, what, 'Nothing to burn', 'The tank holds no tokens.')
      const sig = await this.market.burn(tokens)
      this.tank.tokens = Math.max(0, this.tank.tokens - tokens)
      this.totals.burnedTokens += tokens
      this.totals.burnedSol += tokens * price
      if (this.tank.tokens * price < 1e-6) this.avgCost = 0
      this.recordAction('burn', intent.source, tokens * price, tokens, intent.why, sig, { orderId: intent.orderId })
      this.countOrder(intent)
      if (this.o.armed) await this.refreshBalances()
      return
    }

    // Buying has no size limit either: everything above the network-fee reserve can go in one buy.
    if (isBuy(intent.type)) {
      let sol = intent.sol
      const free = this.spendable
      if (free < MIN_TRADE_SOL) return this.reject(intent.source, what, 'Nothing to spend', `${this.tank.sol.toFixed(4)} SOL in the tank, and ${L.reserveSol} SOL of it stays for network fees.`)
      if (sol > free) { cut('All it has', sol, free, 'SOL'); sol = free }
      if (sol < MIN_TRADE_SOL) return this.reject(intent.source, what, 'Too small', `${sol.toFixed(5)} SOL is below the ${MIN_TRADE_SOL} SOL minimum.`)
      if (!this.tradeGate(intent, 'buy')) return

      const andBurn = intent.type === 'buy_and_burn'
      const impact = this.market.quoteBuy(sol).impactPct
      const fill = await this.market.buy(sol)
      this.afterTrade('buy', fill.sol, price * (1 + impact / 100))
      this.tank.sol -= fill.sol
      const keep = () => {
        this.avgCost = (this.avgCost * this.tank.tokens + fill.sol) / (this.tank.tokens + fill.tokens)
        this.tank.tokens += fill.tokens
      }
      // SOL spent to burn counts as burned the moment it leaves, so it never looks like a trading loss.
      if (andBurn) this.totals.burnedSol += fill.sol
      else keep()
      this.recordAction('buy', intent.source, fill.sol, fill.tokens, intent.why, fill.sig, { orderId: intent.orderId, andBurn })
      this.recordTrade({ id: id(), t: Date.now(), side: 'buy', sol: fill.sol, tokens: fill.tokens, price: this.market.price, actor: 'engine' })
      this.countOrder(intent)
      if (andBurn) {
        try {
          const sig = await this.market.burn(fill.tokens)
          this.totals.burnedTokens += fill.tokens
          this.recordAction('burn', intent.source, fill.sol, fill.tokens, AUTO_BURN, sig, { orderId: intent.orderId })
        } catch (error) {
          // The buy landed and the burn did not: the tokens are still held, so they are booked as a normal buy.
          this.totals.burnedSol -= fill.sol
          keep()
          throw error
        }
      }
      if (this.o.armed) await this.refreshBalances()
      return
    }

    // Selling stays limited: never under cost, never a dump, never a large share of the tank at once.
    let tokens = Math.min(intent.tokens, this.tank.tokens)
    if (tokens * price < MIN_TRADE_SOL) return this.reject(intent.source, what, 'Nothing to sell', 'The tank holds no tokens worth selling.')
    if (tokens < intent.tokens) cut('Holdings', intent.tokens * price, tokens * price, 'SOL')
    if (this.sellLoses(price)) {
      return this.reject(intent.source, what, 'Never below cost', `After the ${this.market.feePct}% fee this sell would return ${((1 - (price * (1 - this.market.feePct / 100)) / this.avgCost) * 100).toFixed(1)}% less than the tokens cost.`)
    }
    const value = this.tankValue
    const maxSellSol = (value * L.maxSellPctOfTank) / 100
    if (tokens * price > maxSellSol) { cut('Sell size', tokens * price, maxSellSol, 'SOL'); tokens = maxSellSol / price }
    const impactCap = this.market.maxSellForImpact(L.maxSellImpactPct)
    if (tokens > impactCap) { cut('Sell impact', tokens * price, impactCap * price, 'SOL'); tokens = impactCap }
    const sold = this.soldLastHour(now)
    const hourCap = value * L.hourlySellX
    if (sold + tokens * price > hourCap) {
      const room = hourCap - sold
      if (room < MIN_TRADE_SOL) return this.reject(intent.source, what, 'Hourly selling', `${sold.toFixed(3)} SOL sold this hour; the cap is ${hourCap.toFixed(3)} SOL.`)
      cut('Hourly selling', tokens * price, room, 'SOL')
      tokens = room / price
    }
    if (tokens * price < MIN_TRADE_SOL) return this.reject(intent.source, what, 'Too small', 'Below the minimum trade size.')
    // The size itself moves the price, so the whole sell is checked too, not just the price it starts at.
    if (L.noSellBelowCost && this.avgCost > 0 && this.market.quoteSell(tokens).sol < this.avgCost * tokens) {
      return this.reject(intent.source, what, 'Never below cost', 'After the fee and the price move of its own size, this sell would return less than the tokens cost.')
    }
    if (!this.tradeGate(intent, 'sell')) return

    const impact = this.market.quoteSell(tokens).impactPct
    const fill = await this.market.sell(tokens)
    this.afterTrade('sell', fill.sol, price * (1 - impact / 100))
    this.tank.sol += fill.sol
    this.tank.tokens = Math.max(0, this.tank.tokens - fill.tokens)
    if (this.tank.tokens * price < 1e-6) this.avgCost = 0
    this.recordAction('sell', intent.source, fill.sol, fill.tokens, intent.why, fill.sig, { orderId: intent.orderId })
    this.recordTrade({ id: id(), t: Date.now(), side: 'sell', sol: fill.sol, tokens: fill.tokens, price: this.market.price, actor: 'engine' })
    this.countOrder(intent)
    if (this.o.armed) await this.refreshBalances()
  }

  private afterTrade(side: Side, sol: number, priceAfter: number): void {
    const now = Date.now()
    this.lastOwnTrade = { side, price: priceAfter, t: now }
    this.ownTradeLog.push({ t: now, sol, side })
    this.totals.engineVolume += sol
  }

  private countOrder(intent: Intent): void {
    const order = this.orders.find((o) => o.id === intent.orderId)
    if (!order) return
    order.fired += 1
    this.emit({ type: 'orders', orders: this.orders })
  }

  // ---- thinking -------------------------------------------------------------

  private spentToday(): number {
    const day = new Date().toISOString().slice(0, 10)
    if (this.totals.aiDay !== day) {
      this.totals.aiDay = day
      this.totals.aiSpendDay = 0
    }
    return this.totals.aiSpendDay
  }

  private get avgThoughtUsd(): number {
    return this.totals.aiCalls > 0 ? this.totals.aiSpend / this.totals.aiCalls : 0.02
  }

  /**
   * How long until the daily AI budget allows another thought, in ms; 0 when one is allowed now.
   * A slice of the budget is free to use at once and the rest unlocks evenly until midnight UTC,
   * so the money lasts the whole day instead of running out in the first hours.
   */
  private thoughtWaitMs(now: number): number {
    const budget = this.limits.aiDailyBudgetUsd
    if (!this.brain.online || budget <= 0) return 0
    const elapsed = (now % DAY_MS) / DAY_MS
    const needed = (this.spentToday() / budget - AI_BURST) / (1 - AI_BURST)
    // Never past midnight UTC: the day's spend starts again from zero there.
    return clamp((needed - elapsed) * DAY_MS, 0, DAY_MS - (now % DAY_MS) + 1000)
  }

  private maybeThink(now: number): void {
    if (this.thinking) return
    // With nothing to spend and nothing held there is no move to make, so no thought is paid for.
    const hasFunds = this.spendable >= MIN_TRADE_SOL || this.tank.tokens * this.market.price >= MIN_TRADE_SOL
    if (!hasFunds) {
      this.funded = false
      this.stance = 'Waiting for fees'
      this.style = 'The tank is spent. Nothing to trade with, and no reason to pay for a thought, until creator fees arrive.'
      return
    }
    if (!this.funded) {
      this.funded = true
      return void this.think('Funds arrived in the tank')
    }
    const paced = this.thoughtWaitMs(now) === 0
    const sinceLast = (now - this.lastThoughtAt) / 1000
    const minute = this.changePct(60)
    if (paced && Math.abs(minute) >= this.wakeMovePct && sinceLast >= this.limits.minWakeSec * 2) {
      return void this.think(`Price moved ${minute.toFixed(1)}% in a minute`)
    }
    if (now >= this.nextWakeAt) {
      const reason = this.wakeReason ?? 'Its own alarm'
      this.wakeReason = null
      void this.think(reason)
    }
  }

  private async think(trigger: string): Promise<void> {
    this.thinking = true
    // Whatever was waiting to be told is in this briefing.
    this.wakeReason = null
    this.emit({ type: 'stats', stats: this.stats() })
    try {
      const briefing = this.briefing(trigger)
      const L = this.limits
      const result: BrainResult = L.aiDailyBudgetUsd > 0
        ? await this.brain.think(briefing)
        : { decision: fallback(briefing), source: 'fallback', costUsd: 0, latencyMs: 0, error: 'The AI budget is set to zero' }
      const now = Date.now()
      this.lastThoughtAt = now
      this.spentToday()
      this.totals.aiSpend += result.costUsd
      this.totals.aiSpendDay += result.costUsd

      // Astra did not answer. One missed call must not wipe its plan: the running strategy and its
      // reflexes stay, and it is asked again shortly. Only a run of misses hands over to Safe mode.
      if (!result.decision) {
        this.misses += 1
        if (this.misses < MISSES_TO_SAFE_MODE && !this.safeMode) {
          const retry = Math.round(Math.min(L.maxWakeSec, 30 * 2 ** (this.misses - 1)))
          this.paced = false
          this.nextWakeAt = now + retry * 1000
          this.pushThought({
            id: id(), t: now, source: 'missed', model: this.o.model, trigger, stance: this.stance, style: this.style,
            thinking: `Astra did not answer${this.misses > 1 ? ` (${this.misses} times in a row)` : ''}. Its strategy and reflexes keep running as they are, and it is asked again in ${retry}s.`,
            noteToSelf: '', nextWakeSec: retry, actionsPlanned: 0, ordersSet: this.orders.length, strategyChange: 'kept',
            costUsd: 0, latencyMs: result.latencyMs, error: result.error,
          })
          return
        }
      }
      const fromAstra = result.decision !== null && result.source === 'astra'
      const decision = result.decision ?? fallback(briefing)
      if (fromAstra) {
        this.totals.aiCalls += 1
        this.misses = 0
      }
      this.safeMode = !fromAstra
      if (decision.textIssues.length) {
        this.reject('astra', 'publish its own words', 'Text check', `Cut from what it wrote, or withheld: ${decision.textIssues.join(', ')}.`)
      }

      // Its own alarm, pushed back when the day's AI budget needs it to wait longer.
      const asked = Math.round(clamp(decision.next_wake_sec, L.minWakeSec, L.maxWakeSec))
      const wake = Math.max(asked, Math.ceil(this.thoughtWaitMs(now) / 1000))
      this.paced = wake > asked
      this.nextWakeAt = now + wake * 1000
      // A stop that tripped or lifted while it was thinking was not in its briefing.
      if (this.wakeReason) this.nextWakeAt = Math.min(this.nextWakeAt, now + Math.max(1000, this.thoughtWaitMs(now)))
      this.stance = decision.stance
      this.style = decision.style
      if (decision.note_to_self) {
        this.notes.push(decision.note_to_self)
        if (this.notes.length > KEEP.notes) this.notes.shift()
      }
      this.wakeMovePct = clamp(decision.wake_on_move_pct || 6, 1, 25)
      const strategyChange = this.applyStrategy(decision, fromAstra ? 'astra' : 'fallback')
      // A strategy run again "as saved" keeps the name and meaning it was saved with.
      const runningStrategy = this.strategies.find((item) => item.id === this.activeStrategyId)
      if (runningStrategy) {
        this.stance = runningStrategy.name
        this.style = runningStrategy.description
      }

      this.pushThought({
        id: id(),
        t: now,
        source: fromAstra ? 'astra' : 'fallback',
        model: fromAstra ? this.o.model : 'fallback policy',
        trigger,
        stance: this.stance,
        style: this.style,
        thinking: decision.thinking,
        noteToSelf: decision.note_to_self,
        nextWakeSec: wake,
        actionsPlanned: decision.actions.length,
        ordersSet: this.orders.length,
        strategyChange,
        costUsd: result.costUsd,
        latencyMs: result.latencyMs,
        error: result.error,
      })

      for (const action of decision.actions) {
        this.enqueue({ type: action.type, sol: action.sol, tokens: action.tokens, why: action.why, source: 'astra' })
      }
    } finally {
      this.thinking = false
      this.emit({ type: 'stats', stats: this.stats() })
    }
  }

  private pushThought(thought: Thought): void {
    this.thoughts.push(thought)
    if (this.thoughts.length > KEEP.thoughts) this.thoughts.shift()
    this.emit({ type: 'thought', thought })
  }

  /**
   * Astra's own trades and burns, newest last, without the automatic second half of a buy-and-burn.
   * What Safe mode did while Astra was offline is not its record to learn from.
   */
  private ownMoves(): EngineAction[] {
    return this.actions.filter((a) => a.source !== 'system' && a.kind !== 'claim' && a.why !== AUTO_BURN && a.strategy !== SAFE_MODE)
  }

  private briefing(trigger: string): Briefing {
    const now = Date.now()
    const price = this.market.price
    const L = this.limits
    const candles: Briefing['market']['candles1m'] = []
    for (const bar of this.bars) {
      const minute = Math.floor(bar.t / 60_000)
      const last = candles[candles.length - 1] as (Briefing['market']['candles1m'][number] & { m?: number }) | undefined
      if (last && last.m === minute) {
        last.h = Math.max(last.h, bar.h)
        last.l = Math.min(last.l, bar.l)
        last.c = bar.c
        last.volSol = round(last.volSol + bar.v, 3)
      } else {
        candles.push(Object.assign({ o: bar.o, h: bar.h, l: bar.l, c: bar.c, volSol: round(bar.v, 3) }, { m: minute }))
      }
    }
    const f1 = this.flow(60, now)
    const f5 = this.flow(300, now)
    const f30 = this.flow(1800, now)
    const span30 = this.range(1800)
    const spendable = this.spendable
    const value = this.tankValue
    const budget = L.aiDailyBudgetUsd
    const spent = this.spentToday()

    const moves = this.ownMoves()
    const average = (values: number[]) => (values.length ? round(values.reduce((sum, v) => sum + v, 0) / values.length, 2) : null)
    const share = (values: number[], good: (v: number) => boolean) => (values.length ? Math.round((values.filter(good).length / values.length) * 100) : null)
    const judged = moves.filter((a) => now - a.t < 7_200_000).map((a) => ({ kind: a.kind, after: this.moveAfter(a, 300, now) }))
    const buyMoves = judged.filter((m) => m.kind === 'buy' && m.after !== null).map((m) => m.after as number)
    const sellMoves = judged.filter((m) => m.kind === 'sell' && m.after !== null).map((m) => m.after as number)

    const blocked: string[] = []
    const reason = (label: string, move: Move) => {
      const why = this.blocked(move, now)
      if (why) blocked.push(`${label}: ${why}`)
      return why === null
    }
    const canBuy = reason('buy and buy_and_burn', 'buy_and_burn')
    if (canBuy) reason('buy (to hold)', 'buy')
    const canSell = reason('sell', 'sell')
    const canBurn = reason('burn', 'burn')
    const sellRoom = Math.max(0, Math.min((value * L.maxSellPctOfTank) / 100, value * L.hourlySellX - this.soldLastHour(now)))

    return {
      coin: this.o.ticker || this.o.mint,
      now: new Date(now).toISOString(),
      wokeBecause: trigger,
      market: {
        priceSol: price,
        mcapSol: round(this.market.mcapSol, 2),
        venue: this.market.venue === 'pool' ? 'PumpSwap pool' : 'pump.fun bonding curve',
        tradeFeePct: this.market.feePct,
        watchedMin: this.bars.length ? round((now - this.bars[0].t) / 60_000, 1) : 0,
        changePct: { s10: round(this.changePct(10), 2), m1: round(this.changePct(60), 2), m5: round(this.changePct(300), 2), m30: round(this.changePct(1800), 2) },
        range30m: { highVsNowPct: price ? round((span30.high / price - 1) * 100, 2) : 0, lowVsNowPct: price ? round((span30.low / price - 1) * 100, 2) : 0 },
        candles1m: candles.slice(-30).map(({ o, h, l, c, volSol }) => ({ o, h, l, c, volSol })),
        recentTrades: this.trades.slice(-25).map((t) => ({ secAgo: Math.round((now - t.t) / 1000), who: t.actor === 'engine' ? 'you' : 'trader', side: t.side, sol: round(t.sol, 3) })),
        flow: {
          buys1mSol: round(f1.buys, 3), sells1mSol: round(f1.sells, 3),
          buys5mSol: round(f5.buys, 3), sells5mSol: round(f5.sells, 3),
          buys30mSol: round(f30.buys, 3), sells30mSol: round(f30.sells, 3),
          trades5m: f5.count,
          biggestBuy5mSol: round(f5.biggestBuy, 3),
          biggestSell5mSol: round(f5.biggestSell, 3),
        },
        secSinceLastTraderTrade: Math.round((now - this.lastTraderTradeAt) / 1000),
        pool: {
          solDepth: round(this.market.solReserve, 2),
          buyToMove1PctSol: round(this.market.maxBuyForImpact(1), 3),
          buyToMove5PctSol: round(this.market.maxBuyForImpact(5), 3),
          sellToMove1PctSol: round(this.market.maxSellForImpact(1) * price, 3),
          sellToMove5PctSol: round(this.market.maxSellForImpact(5) * price, 3),
          allSpendableWouldMovePct: spendable >= MIN_TRADE_SOL ? round(this.market.quoteBuy(spendable).impactPct, 2) : 0,
        },
        holders: this.holders && {
          top10PctOfSupply: round(this.holders.top10Pct, 2),
          largestPctOfSupply: round(this.holders.largestPct, 2),
          poolPctOfSupply: round(this.holders.poolPct, 2),
          yourPctOfSupply: round(this.holders.ownPct, 2),
          minutesOld: Math.round((now - this.holders.t) / 60_000),
        },
        sol: {
          usd: round(this.solPrice.usd, 2),
          change1hPct: this.solPrice.change1hPct === null ? null : round(this.solPrice.change1hPct, 2),
          change24hPct: this.solPrice.change24hPct === null ? null : round(this.solPrice.change24hPct, 2),
        },
      },
      tank: {
        sol: round(this.tank.sol),
        spendableSol: round(spendable),
        tokens: Math.round(this.tank.tokens),
        valueSol: round(value),
        inventoryPct: value > 0 ? round((this.tank.tokens * price / value) * 100, 1) : 0,
        avgCostSol: this.avgCost,
        sellBreakEvenPct: round((1 / (1 - this.market.feePct / 100) - 1) * 100, 2),
        priceVsCostPct: this.avgCost > 0 && this.tank.tokens > 0 ? round((price / this.avgCost - 1) * 100, 2) : null,
        pendingFeesSol: round(this.pendingFees),
        burnedPctOfSupply: this.burnedPct(),
        burnedSol: round(this.totals.burnedSol),
        tradingResultSol: round(this.trading),
        tradingResultTodaySol: round(this.trading - this.day.startTrading),
      },
      canDoNow: {
        buySol: canBuy ? round(spendable) : 0,
        sellTokens: canSell ? Math.floor(Math.min(this.tank.tokens, sellRoom / price, this.market.maxSellForImpact(L.maxSellImpactPct))) : 0,
        burnTokens: canBurn ? Math.floor(this.tank.tokens) : 0,
        blocked,
      },
      limits: L,
      limitUse: {
        tradesLastMin: this.ownTradeLog.filter((e) => now - e.t < 60_000).length,
        soldLastHourSol: round(this.soldLastHour(now), 3),
        sellCapPerHourSol: round(value * L.hourlySellX, 3),
      },
      safetyStops: this.stops(now).map((s) => ({ name: s.title, detail: s.detail, blocks: s.blocks, endsInSec: s.until === null ? null : Math.max(0, Math.round((s.until - now) / 1000)) })),
      ai: {
        spentTodayUsd: round(spent, 3),
        dailyBudgetUsd: budget,
        avgThoughtUsd: round(this.avgThoughtUsd, 4),
        thoughtsAffordableToday: Math.max(0, Math.floor((budget - spent) / this.avgThoughtUsd)),
        earliestNextThoughtSec: Math.ceil(this.thoughtWaitMs(now) / 1000),
      },
      currentStance: this.stance,
      playbook: this.strategyView().map((s) => ({
        name: s.name,
        description: s.description,
        running: s.active,
        timesUsed: s.timesUsed,
        minutesRun: round(s.activeSec / 60, 1),
        moves: s.moves,
        resultSol: round(s.pnlSol, 4),
        burnedSol: round(s.burnedSol, 4),
        lastUsedMinAgo: Math.round((now - s.lastUsedAt) / 60_000),
        orders: s.orders.map((o) => ({ when: o.when, pct: o.pct, sol: o.sol, windowSec: o.windowSec, do: o.do, sizePct: o.sizePct, cooldownSec: o.cooldownSec })),
      })),
      wakeOnMovePct: this.wakeMovePct,
      standingOrders: this.orders.map((o) => ({
        when: o.when, pct: o.pct, sol: o.sol, windowSec: o.windowSec, do: o.do, sizePct: o.sizePct, cooldownSec: o.cooldownSec,
        fired: o.fired,
        avgMove5mPct: average(moves.filter((a) => a.orderId === o.id).map((a) => this.moveAfter(a, 300, now)).filter((v): v is number => v !== null)),
        waiting: o.waiting,
        why: o.why,
      })),
      yourMoves: moves.slice(-12).map((a) => ({
        minAgo: round((now - a.t) / 60_000, 1),
        kind: a.andBurn ? 'buy_and_burn' : a.kind,
        by: a.source === 'astra' ? 'you, in a thought' : 'your reflex',
        strategy: a.strategy ?? '',
        sol: round(a.sol, 3),
        move1mPct: this.moveAfter(a, 60, now),
        move5mPct: this.moveAfter(a, 300, now),
        move15mPct: this.moveAfter(a, 900, now),
        nowVsThenPct: a.price ? round((price / a.price - 1) * 100, 2) : 0,
        why: a.why,
      })),
      scorecard: {
        buys: { count: buyMoves.length, avgMove5mPct: average(buyMoves), higherAfter5mPct: share(buyMoves, (v) => v > 0) },
        sells: { count: sellMoves.length, avgMove5mPct: average(sellMoves), lowerAfter5mPct: share(sellMoves, (v) => v < 0) },
      },
      recentRejections: this.rejections.slice(-8).map((r) => ({ secAgo: Math.round((now - r.t) / 1000), attempted: r.attempted, rule: r.rule })),
      notesToSelf: this.notes,
    }
  }

  // ---- views ----------------------------------------------------------------

  private burnedPct(): number {
    const original = this.market.supply + this.totals.burnedTokens
    return original > 0 ? round((this.totals.burnedTokens / original) * 100, 4) : 0
  }

  stats(): Stats {
    const now = Date.now()
    const price = this.market.price
    const value = this.tankValue
    return {
      t: now,
      mode: this.o.armed ? 'live' : 'unarmed',
      price,
      solUsd: this.solPrice.usd,
      mcapSol: this.market.mcapSol,
      supply: this.market.supply,
      tankSol: this.tank.sol,
      tankTokens: this.tank.tokens,
      tankValueSol: value,
      spendableSol: this.spendable,
      inventoryPct: value > 0 ? (this.tank.tokens * price / value) * 100 : 0,
      avgCost: this.avgCost,
      pnlSol: value - this.contributed,
      tradingSol: this.trading,
      burnedSol: this.totals.burnedSol,
      pendingFeesSol: this.pendingFees,
      feesClaimedSol: this.totals.feesClaimed,
      feesToEngineSol: this.totals.feesToEngine,
      feesToAiSol: this.totals.feesToAi,
      aiReserveSol: this.aiReserve,
      aiSentSol: this.totals.aiSent,
      oneWallet: this.market.oneWallet,
      burnedTokens: this.totals.burnedTokens,
      burnedPct: this.burnedPct(),
      engineVolumeSol: this.totals.engineVolume,
      traderVolumeSol: this.totals.traderVolume,
      aiSpendUsd: this.totals.aiSpend,
      aiSpendTodayUsd: this.spentToday(),
      aiCalls: this.totals.aiCalls,
      astra: !this.brain.online || this.limits.aiDailyBudgetUsd <= 0 || this.safeMode ? 'offline' : this.misses > 0 ? 'retrying' : 'ok',
      nextWakeAt: this.nextWakeAt,
      aiPaced: this.paced,
      funded: this.funded,
      thinking: this.thinking,
      tradesLastMin: this.ownTradeLog.filter((e) => now - e.t < 60_000).length,
      soldHourSol: this.soldLastHour(now),
      stops: this.stops(now),
      stance: this.stance,
      style: this.style,
      wakeMovePct: this.wakeMovePct,
      venue: this.market.venue,
      tradeFeePct: this.market.feePct,
    }
  }

  snapshot(): Snapshot {
    return {
      coin: { name: this.o.coinName, ticker: this.o.ticker, mint: this.o.mint },
      model: this.o.model,
      brain: this.brain.online ? 'astra' : 'fallback',
      wallets: { engine: this.o.walletAddress, ai: this.o.aiWalletAddress },
      limits: this.limits,
      stats: this.stats(),
      bars: this.bars,
      trades: this.trades.slice(-KEEP.tradesShown),
      actions: this.actions,
      rejections: this.rejections,
      orders: this.orders,
      thoughts: this.thoughts,
      strategies: this.strategyView(),
    }
  }

  // ---- memory across restarts ----------------------------------------------

  private save(): boolean {
    try {
      mkdirSync(dirname(this.o.stateFile), { recursive: true })
      writeFileSync(this.o.stateFile, JSON.stringify({
        mint: this.o.mint,
        armed: this.o.armed,
        tank: this.tank,
        avgCost: this.avgCost,
        contributed: this.contributed,
        aiReserve: this.aiReserve,
        aiSendAfter: this.aiSendAfter,
        stance: this.stance,
        style: this.style,
        funded: this.funded,
        lastOwnTrade: this.lastOwnTrade,
        ownTradeLog: this.ownTradeLog,
        totals: this.totals,
        actions: this.actions,
        rejections: this.rejections,
        orders: this.orders,
        thoughts: this.thoughts,
        notes: this.notes,
        strategies: this.strategyView(),
        activeStrategyId: this.activeStrategyId,
        wakeMovePct: this.wakeMovePct,
        day: this.day,
        lossStopDate: this.lossStopDate,
        safeMode: this.safeMode,
      }))
      // What the market did, kept apart from the books: the chart and the trade list carry on after a restart.
      writeFileSync(this.marketFile, JSON.stringify({ mint: this.o.mint, savedAt: Date.now(), bars: this.bars, trades: this.trades }))
      return true
    } catch (error) {
      console.error('[engine] could not save state:', error instanceof Error ? error.message : error)
      return false
    }
  }

  private get marketFile(): string {
    return this.o.stateFile.replace(/\.json$/, '') + '.market.json'
  }

  /** Price bars and trades seen before the restart. Anything older than the chart keeps is dropped. */
  private loadMarket(): void {
    if (!existsSync(this.marketFile)) return
    try {
      const saved = JSON.parse(readFileSync(this.marketFile, 'utf8'))
      if (saved.mint !== this.o.mint) return
      const from = Date.now() - KEEP.bars * 1000
      const bars = ((saved.bars ?? []) as Bar[]).filter((b) => b.t >= from && b.t <= Date.now() && b.c > 0)
      const trades = ((saved.trades ?? []) as MarketTrade[]).filter((t) => t.t >= from)
      this.bars = bars.slice(-KEEP.bars)
      this.trades = trades.slice(-KEEP.trades)
    } catch (error) {
      console.error('[engine] could not read saved market history:', error instanceof Error ? error.message : error)
    }
  }

  /** True when a saved state for this coin and mode was read. */
  private load(): boolean {
    if (!existsSync(this.o.stateFile)) return false
    try {
      const saved = JSON.parse(readFileSync(this.o.stateFile, 'utf8'))
      if (saved.mint !== this.o.mint || saved.armed !== this.o.armed) return false
      // Reflexes saved before sizes were measured against spendable SOL and held tokens.
      type Old = Partial<StandingOrder> & { sizePctTank?: number }
      const order = (o: Old): StrategyOrder => ({
        when: o.when ?? 'drop', pct: o.pct ?? 0, sol: o.sol ?? 0, windowSec: o.windowSec ?? 30, do: o.do ?? 'buy',
        sizePct: o.sizePct ?? o.sizePctTank ?? 5, cooldownSec: o.cooldownSec ?? 60, why: o.why ?? '',
      })
      // Armed too: the saved tank is the books the wallet is squared with on the first reading.
      this.tank = saved.tank ?? this.tank
      this.avgCost = saved.avgCost ?? 0
      this.contributed = saved.contributed ?? 0
      this.aiReserve = saved.aiReserve ?? 0
      this.aiSendAfter = saved.aiSendAfter ?? 0
      this.stance = saved.stance ?? this.stance
      this.style = saved.style ?? ''
      this.funded = saved.funded ?? false
      this.lastOwnTrade = saved.lastOwnTrade ?? null
      this.ownTradeLog = saved.ownTradeLog ?? []
      Object.assign(this.totals, saved.totals ?? {})
      this.actions = saved.actions ?? []
      this.rejections = saved.rejections ?? []
      this.orders = ((saved.orders ?? []) as Old[]).map((o) => ({ ...order(o), id: o.id ?? id(), setAt: o.setAt ?? Date.now(), fired: o.fired ?? 0, lastFiredAt: o.lastFiredAt ?? null, waiting: null }))
      this.thoughts = saved.thoughts ?? []
      this.notes = saved.notes ?? []
      this.strategies = ((saved.strategies ?? []) as Strategy[]).map((s) => ({ ...s, orders: (s.orders as Old[]).map(order) }))
      this.activeStrategyId = saved.activeStrategyId ?? null
      this.wakeMovePct = saved.wakeMovePct ?? 6
      this.day = saved.day ?? this.day
      this.lossStopDate = saved.lossStopDate ?? ''
      this.safeMode = saved.safeMode ?? false
      // State saved before burns were totalled in SOL: rebuild the total from what is on record.
      if (saved.totals?.burnedSol === undefined) {
        const fromActions = this.actions.reduce((sum, a) => (a.kind === 'burn' ? sum + a.sol : sum), 0)
        const fromStrategies = this.strategies.reduce((sum, s) => sum + (s.burnedSol ?? 0), 0)
        this.totals.burnedSol = Math.max(fromActions, fromStrategies)
      }
      return true
    } catch (error) {
      console.error('[engine] could not read saved state:', error instanceof Error ? error.message : error)
      return false
    }
  }

  shutdown(): void {
    this.save()
  }
}

function describe(intent: Intent): string {
  if (intent.type === 'sell') return `sell ${Math.round(intent.tokens).toLocaleString('en-US')} tokens`
  if (intent.type === 'burn') return `burn ${Math.round(intent.tokens).toLocaleString('en-US')} tokens`
  return `${intent.type === 'buy' ? 'buy' : 'buy and burn'} with ${intent.sol.toFixed(4)} SOL`
}
