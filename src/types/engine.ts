// Shared between the engine (Node) and the desk (browser).

/** live: transactions are sent. unarmed: built and simulated against the live chain, never sent. */
export type EngineMode = 'live' | 'unarmed'
export type Side = 'buy' | 'sell'

/** One trade on the coin, by anyone. */
export interface MarketTrade {
  id: string
  t: number
  side: Side
  sol: number
  tokens: number
  /** SOL per token after the trade. */
  price: number
  actor: 'trader' | 'engine'
}

export type ActionKind = 'buy' | 'sell' | 'burn' | 'claim' | 'pay'
/** astra: decided in a thought. order: a standing order Astra wrote, fired by the engine. system: fee claims, and the AI share sent to its wallet. */
export type ActionSource = 'astra' | 'order' | 'system'

/** Something the engine did on chain (or on paper), with the reason it gave. */
export interface EngineAction {
  id: string
  t: number
  kind: ActionKind
  source: ActionSource
  sol: number
  tokens: number
  price: number
  /** The comment shown on the chart. */
  why: string
  orderId?: string
  sig?: string
  /** The strategy that was running when it happened. */
  strategy?: string
  /** A buy whose tokens were burned straight away. */
  andBurn?: boolean
}

/** An action a hard limit stopped or cut down. */
export interface Rejection {
  id: string
  t: number
  source: ActionSource
  attempted: string
  rule: string
  detail: string
}

/**
 * What sets a reflex off.
 * drop / rise: the price moved pct percent within windowSec.
 * quiet: nobody traded for windowSec.
 * below_cost / above_cost: the price is pct percent under or over the tank's average cost.
 * big_sell / big_buy: one trader trade of at least sol SOL.
 * volume_spike: traders did at least sol SOL of volume within windowSec.
 */
export type OrderTrigger = 'drop' | 'rise' | 'quiet' | 'below_cost' | 'above_cost' | 'big_sell' | 'big_buy' | 'volume_spike'
export type OrderDo = 'buy' | 'sell' | 'buy_and_burn' | 'burn'

/** One reflex inside a saved strategy. */
export interface StrategyOrder {
  when: OrderTrigger
  /** Percent threshold (drop, rise, below_cost, above_cost). 0 for the others. */
  pct: number
  /** SOL threshold (big_sell, big_buy, volume_spike). 0 for the others. */
  sol: number
  windowSec: number
  do: OrderDo
  /** Percent of what the move draws on: spendable SOL for buys, held tokens for sells and burns. */
  sizePct: number
  cooldownSec: number
  why: string
}

/** A reflex Astra leaves behind so the engine can react between thoughts. */
export interface StandingOrder extends StrategyOrder {
  id: string
  setAt: number
  fired: number
  lastFiredAt: number | null
  /** Why it cannot act right now (nothing to spend, price under cost, a safety stop). Null when it can. */
  waiting: string | null
}

/** A way of making the market that Astra invented, named, and can switch back to at any time. */
export interface Strategy {
  id: string
  name: string
  description: string
  orders: StrategyOrder[]
  createdAt: number
  lastUsedAt: number
  timesUsed: number
  /** Seconds it has been the running strategy. */
  activeSec: number
  /** Trades and burns made while it ran. */
  moves: number
  /** Trading result while it ran, in SOL: fee income and burns are left out. */
  pnlSol: number
  /** SOL value of what it burned while it ran. */
  burnedSol: number
  active: boolean
}

/** What a thought did to the strategy: invented one, switched to a saved one, changed the running one, or kept it. */
export type StrategyChange = 'new' | 'switched' | 'revised' | 'kept' | 'none'

export interface Thought {
  id: string
  t: number
  /** astra: the model decided. missed: the model did not answer and the running strategy was kept. fallback: Safe mode. */
  source: 'astra' | 'fallback' | 'missed'
  model: string
  /** What woke it: its own alarm, a big move, or first funds. */
  trigger: string
  /** Its own name for how it is making the market right now. */
  stance: string
  style: string
  thinking: string
  noteToSelf: string
  nextWakeSec: number
  actionsPlanned: number
  ordersSet: number
  strategyChange?: StrategyChange
  costUsd: number
  latencyMs: number
  error?: string
}

/**
 * Enforced in code. The model reads them and cannot change them.
 * Buys and burns have no size limit: everything above the reserve is Astra's to spend.
 */
export interface HardLimits {
  /** SOL left in the wallet so it can always pay network fees. */
  reserveSol: number
  /** Sells only: the most one sell may be, as a percent of the tank's value. */
  maxSellPctOfTank: number
  /** Sells only: the most one sell may move the price, in percent. */
  maxSellImpactPct: number
  /** Sells only: SOL sold per hour, as a multiple of the tank's value. */
  hourlySellX: number
  /** An opposite-direction trade needs the price to have moved this much first. */
  minReversalPct: number
  reversalWindowSec: number
  noSellBelowCost: boolean
  maxTradesPerMin: number
  maxStandingOrders: number
  minWakeSec: number
  maxWakeSec: number
  aiDailyBudgetUsd: number
  /** Share of every fee claim that is the AI's, in percent. */
  aiSharePct: number
  /** The AI share is sent to its own wallet each time this much SOL has built up. 0: the engine sends nothing. */
  aiSendAtSol: number
  /** Safety stop: a fall this deep from the 10-minute high pauses all buying. 0 turns it off. */
  crashPausePct: number
  crashPauseSec: number
  /** Safety stop: a trading loss this large in one UTC day, as a percent of the tank, stops buying to hold until the next day. 0 turns it off. */
  dailyLossPct: number
}

/** An automatic stop that is tripped right now. Nobody sets or clears these by hand. */
export interface SafetyStop {
  key: 'crash' | 'loss' | 'stale' | 'failures'
  title: string
  detail: string
  /** What it holds back, in words. */
  blocks: string
  /** When it lifts, ms. Null: when its cause is gone. */
  until: number | null
}

export interface Bar {
  /** Start of the second, ms. */
  t: number
  o: number
  h: number
  l: number
  c: number
  /** SOL traded in the bar: everyone, and the engine's part of it. */
  v: number
  ev: number
}

export interface Stats {
  t: number
  mode: EngineMode
  price: number
  /** USD per SOL; 0 until a price source answers. */
  solUsd: number
  mcapSol: number
  supply: number
  tankSol: number
  tankTokens: number
  tankValueSol: number
  /** SOL above the network-fee reserve: what Astra can spend right now. */
  spendableSol: number
  inventoryPct: number
  avgCost: number
  pnlSol: number
  /** What trading did to the tank: fee income and burns are left out. */
  tradingSol: number
  /** SOL value of everything burned, at the time of each burn. */
  burnedSol: number
  pendingFeesSol: number
  feesClaimedSol: number
  feesToEngineSol: number
  feesToAiSol: number
  /** SOL in the engine wallet that is the AI's share and not the tank's. */
  aiReserveSol?: number
  /** The AI's share already sent to its own wallet. */
  aiSentSol?: number
  /** The AI share stays in the engine wallet instead of going to a second one. */
  oneWallet?: boolean
  burnedTokens: number
  burnedPct: number
  engineVolumeSol: number
  traderVolumeSol: number
  aiSpendUsd: number
  aiSpendTodayUsd: number
  aiCalls: number
  /** ok: answering. retrying: missed its last call, the running strategy is kept. offline: Safe mode. */
  astra: 'ok' | 'retrying' | 'offline'
  nextWakeAt: number
  /** True when the next thought was pushed back so the day's AI budget lasts. */
  aiPaced: boolean
  /** False while the tank has nothing to spend and nothing held: Astra sleeps until fees arrive. */
  funded: boolean
  thinking: boolean
  tradesLastMin: number
  soldHourSol: number
  stops: SafetyStop[]
  stance: string
  style: string
  /** A price move within a minute, in percent, that wakes Astra early. Astra sets it. */
  wakeMovePct: number
  venue: 'curve' | 'pool'
  tradeFeePct: number
}

export interface CoinInfo {
  name: string
  ticker: string
  mint: string
}

/** What the server answers instead of a snapshot while no coin is set. */
export interface NotLaunched {
  launched: false
  limits: HardLimits
  model: string
  mode: 'live' | 'unarmed'
  build?: string
}

export interface Snapshot {
  /** Which build the server is. A page built from another one reloads itself. */
  build?: string
  coin: CoinInfo
  model: string
  brain: 'astra' | 'fallback'
  wallets: { engine: string; ai: string }
  limits: HardLimits
  stats: Stats
  bars: Bar[]
  trades: MarketTrade[]
  actions: EngineAction[]
  rejections: Rejection[]
  orders: StandingOrder[]
  thoughts: Thought[]
  strategies: Strategy[]
}

export type StreamEvent =
  | { type: 'stats'; stats: Stats }
  | { type: 'bar'; bar: Bar }
  | { type: 'trade'; trade: MarketTrade }
  | { type: 'action'; action: EngineAction }
  | { type: 'reject'; rejection: Rejection }
  | { type: 'orders'; orders: StandingOrder[] }
  | { type: 'thought'; thought: Thought }
  | { type: 'strategies'; strategies: Strategy[] }
