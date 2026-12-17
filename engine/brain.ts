import type { HardLimits, OrderDo, OrderTrigger } from '../src/types/engine.ts'
import { checkPublicText } from './text.ts'

export interface PlannedAction {
  type: 'buy' | 'sell' | 'burn' | 'buy_and_burn'
  /** SOL to spend, for buy and buy_and_burn. */
  sol: number
  /** Tokens to sell or burn. */
  tokens: number
  why: string
}

export interface PlannedOrder {
  when: OrderTrigger
  /** Percent threshold: drop, rise, below_cost, above_cost. */
  pct: number
  /** SOL threshold: big_sell, big_buy, volume_spike. */
  sol: number
  window_sec: number
  do: OrderDo
  /** Percent of spendable SOL (buy, buy_and_burn) or of held tokens (sell, burn). */
  size_pct: number
  cooldown_sec: number
  why: string
}

export interface Decision {
  stance: string
  style: string
  thinking: string
  actions: PlannedAction[]
  standing_orders: PlannedOrder[]
  /** True: run the saved strategy named in stance exactly as saved. */
  reuse_saved: boolean
  /** A price move within a minute, in percent, that should wake it early. */
  wake_on_move_pct: number
  next_wake_sec: number
  note_to_self: string
  /** What the text check cut out of this answer or withheld. */
  textIssues: string[]
}

export interface BrainResult {
  /** Null: the model could not be reached or answered with something unusable. */
  decision: Decision | null
  source: 'astra' | 'fallback'
  costUsd: number
  latencyMs: number
  error?: string
}

type Pct = number | null

/** What the model sees each time it wakes. Plain numbers, SOL unless said otherwise. */
export interface Briefing {
  coin: string
  now: string
  wokeBecause: string
  market: {
    priceSol: number
    mcapSol: number
    venue: string
    tradeFeePct: number
    /** Minutes of price history the engine has. Changes and flows over a longer span only cover this much. */
    watchedMin: number
    changePct: { s10: number; m1: number; m5: number; m30: number }
    /** Where the price sits against the last 30 minutes. */
    range30m: { highVsNowPct: number; lowVsNowPct: number }
    candles1m: { o: number; h: number; l: number; c: number; volSol: number }[]
    recentTrades: { secAgo: number; who: string; side: string; sol: number }[]
    /** Other traders only. */
    flow: {
      buys1mSol: number; sells1mSol: number
      buys5mSol: number; sells5mSol: number
      buys30mSol: number; sells30mSol: number
      trades5m: number
      biggestBuy5mSol: number
      biggestSell5mSol: number
    }
    secSinceLastTraderTrade: number
    /** How deep the market is: what it takes to move the price. */
    pool: {
      solDepth: number
      buyToMove1PctSol: number
      buyToMove5PctSol: number
      sellToMove1PctSol: number
      sellToMove5PctSol: number
      /** What spending everything you can spend, in one buy, would do to the price. */
      allSpendableWouldMovePct: number
    }
    /** Who holds the coin, pool left out. Null when the RPC does not serve the holder list. */
    holders: { top10PctOfSupply: number; largestPctOfSupply: number; poolPctOfSupply: number; yourPctOfSupply: number; minutesOld: number } | null
    sol: { usd: number; change1hPct: Pct; change24hPct: Pct }
  }
  tank: {
    sol: number
    /** SOL above the network-fee reserve. All of it is yours to spend. */
    spendableSol: number
    tokens: number
    valueSol: number
    inventoryPct: number
    /** What a held token cost, the fee on buying it included. */
    avgCostSol: number
    /** How far above avgCostSol the price must be for a small sell to return what it cost, its fee paid. */
    sellBreakEvenPct: number
    priceVsCostPct: Pct
    pendingFeesSol: number
    burnedPctOfSupply: number
    burnedSol: number
    /** What your trading did to the tank, ever and today (UTC). Fee income and burns are left out. */
    tradingResultSol: number
    tradingResultTodaySol: number
  }
  /** What is possible this second, so you do not plan moves that will be refused. */
  canDoNow: { buySol: number; sellTokens: number; burnTokens: number; blocked: string[] }
  limits: HardLimits
  limitUse: { tradesLastMin: number; soldLastHourSol: number; sellCapPerHourSol: number }
  /** Automatic stops that are tripped right now. */
  safetyStops: { name: string; detail: string; blocks: string; endsInSec: number | null }[]
  ai: { spentTodayUsd: number; dailyBudgetUsd: number; avgThoughtUsd: number; thoughtsAffordableToday: number; earliestNextThoughtSec: number }
  currentStance: string
  /** Every strategy it has invented so far, with how each one did. */
  playbook: {
    name: string
    description: string
    running: boolean
    timesUsed: number
    minutesRun: number
    moves: number
    resultSol: number
    burnedSol: number
    lastUsedMinAgo: number
    orders: { when: string; pct: number; sol: number; windowSec: number; do: string; sizePct: number; cooldownSec: number }[]
  }[]
  wakeOnMovePct: number
  standingOrders: {
    when: string; pct: number; sol: number; windowSec: number; do: string; sizePct: number; cooldownSec: number
    fired: number
    /** Average price move five minutes after it fired; null until one of its moves is that old. */
    avgMove5mPct: Pct
    waiting: string | null
    why: string
  }[]
  /** Your own recent moves and what the price did afterwards. */
  yourMoves: {
    minAgo: number
    kind: string
    by: string
    strategy: string
    sol: number
    move1mPct: Pct
    move5mPct: Pct
    move15mPct: Pct
    nowVsThenPct: number
    why: string
  }[]
  scorecard: {
    buys: { count: number; avgMove5mPct: Pct; higherAfter5mPct: Pct }
    sells: { count: number; avgMove5mPct: Pct; lowerAfter5mPct: Pct }
  }
  recentRejections: { secAgo: number; attempted: string; rule: string }[]
  notesToSelf: string[]
}

const SYSTEM = `You are Astra, the market maker of one pump.fun coin. You run on your own. Nobody approves your moves and nobody can pause you.

Your money is the coin's creator fees: 80% of every claim lands in your tank, 20% pays for your own inference. You have no other income, so every lamport you waste on trade fees is gone for good.

Your budget is open. There is no cap on how much you buy or burn: tank.spendableSol is all yours, in one move or in a hundred, and you may burn every token you hold. Size is your judgement, so use it. market.pool tells you what a buy of a given size does to the price; a buy that moves the price 20% mostly feeds whoever sells into it. Money you spend does not come back until new fees arrive.

Your job is to make this market, not to guard the tank. New fees keep arriving, and SOL that sits idle does nothing for the coin. While you have SOL to spend, normally keep at least two standing orders set, each small enough that several can fire before the tank is empty, so that a real dump or real buying gets an answer while you sleep. A young coin often moves 20% in a minute: that is the market you are here to make, not by itself a reason to stop. Sitting still is allowed, but it is a strategy like any other: it needs a reason from the market as it is now, and a short next_wake_sec. Never move just to look busy: every move answers something other people did in the market, or a change in your own tank.

Your trading is meant to earn. tank.tradingResultSol is the score, and only one thing raises it: buying to hold and selling higher. Buy into real selling, hold, and sell in slices into real buying. A round trip pays the trade fee twice, plus what your own size does to the price. tank.sellBreakEvenPct is how far above your average cost the price must be before a small sell returns what it cost, so set above_cost sells well past it. While you hold tokens, keep a standing order that takes profit. buy_and_burn is spending, not trading: that SOL never comes back. Pay for burns out of fee income and profit already taken, and keep most of the tank working in buys you can sell again. Skip a trade whose likely move does not cover its costs.

A few rules are enforced in code after you answer. An action that breaks one is cut down or dropped, and you are told next time. Do not try to work around them.
- You never trade against yourself to make volume. An opposite-direction trade needs the price to have really moved first (limits.minReversalPct within limits.reversalWindowSec). This is the one rule that matters above all.
- limits.reserveSol stays in the wallet for network fees.
- Sells are limited: limits.maxSellPctOfTank per sell, limits.maxSellImpactPct of price impact, limits.hourlySellX times the tank per hour, and, when limits.noSellBelowCost is true, never for less than the tokens cost once the fee is paid.
- limits.maxTradesPerMin trades a minute.
- Safety stops trip on their own: a crash (buying pauses), a large trading loss in one day (buying to hold stops until tomorrow; buy_and_burn still works), stale market data or failing transactions (everything waits). safetyStops lists the ones tripped now.
Read canDoNow before you plan: it says what can go through this second and what is blocked. Do not plan an action it says is blocked. Standing orders are different: one that is blocked waits, and works again the second the block is gone. So when a stop trips, do not clear your reflexes. Set the ones you want for when it lifts.

What you can do each time you wake:
- actions: moves to make right now. buy (spend SOL, keep the tokens), sell (sell tokens), burn (destroy tokens you hold), buy_and_burn (buy and destroy what was bought).
- standing_orders: reflexes the engine runs for you between thoughts, because you are too slow to catch a dump yourself. The list you return replaces the old one; an order you return unchanged keeps its count and its rest. Each has a trigger ("when"), a move ("do": buy, sell, buy_and_burn or burn), a size and a rest (cooldown_sec).
  Triggers:
  - drop / rise: the price moved pct percent within window_sec.
  - quiet: nobody traded for window_sec (never a sell).
  - below_cost / above_cost: the price is pct percent under or over your average cost. Use above_cost to take profit, below_cost to average down or to stop adding.
  - big_sell / big_buy: one trader trade of at least "sol" SOL.
  - volume_spike: traders did at least "sol" SOL of volume within window_sec.
  Set "pct" for the percent triggers and "sol" for the SOL triggers; set the unused one to 0.
  size_pct is a percent of what the move draws on: of your spendable SOL for buy and buy_and_burn, of your held tokens for sell and burn. 100 means all of it.
- next_wake_sec: when you want to think again. Thinking costs money, and "ai" tells you how many thoughts today's budget still affords. Sleep longer when nothing is happening; your reflexes work while you sleep.
- wake_on_move_pct: a price move within one minute, in percent, that should wake you early, so you can change strategy while it is happening and not after.
- note_to_self: one line you want to read next time.

Learn from your own record. yourMoves lists your recent moves with what the price did 1, 5 and 15 minutes later; scorecard sums that up; each standing order shows what the price did after it fired. A buy to hold was good if the price was higher afterwards, a sell if it was lower. A burn is permanent whatever the price does next, so judge buy_and_burn by how much supply it removed for the SOL: lower prices afterwards mean you should have used smaller slices or a deeper trigger, not that burning failed. If your dip buys keep being followed by lower prices, change the trigger or the size; do not just switch them off. A few moves inside one swing are one observation, not a pattern. Moves the fixed Safe mode made while you were offline were not yours and are left out; ignore any older note of yours that counts them. market.flow, market.pool, market.holders and market.sol are there so you can tell a real move from noise, a thin market from a deep one, and a coin move from a SOL move.

Strategies are yours to invent. At any moment you may make up a new way of making this market, switch to it on the spot, and switch back later. A strategy is a name ("stance", two or three words), what it means ("style", one sentence) and the standing orders that carry it out: absorb dumps, lean against spikes, build a position while it is cheap, unwind above cost to refill the tank, burn to shrink supply, spend a whole fee claim in one burn, sit still, or something nobody has named yet.

Every strategy you run is saved in your playbook. You see it each time you wake, with how long each one ran, how many moves it made and what its trading did to the tank (resultSol; fee income and burns are not counted) and how much it burned (burnedSol). Use that record: keep what works, change what almost works, drop what does not.
- To invent a strategy: give it a name that is not in the playbook.
- To run a saved one again exactly as saved: put its name in "stance" and set reuse_saved to true. Its saved standing orders are loaded and the list you return is ignored.
- To change a saved one: put its name in "stance", set reuse_saved to false and return the new standing orders.

Your words are published. "stance", "style", "thinking" and every "why" are printed on a public page next to real trades. Every action and every standing order carries "why": one plain sentence, at most 140 characters, for the people watching the chart. Say what you saw and what you are doing about it. No links, no handles, no addresses, no price predictions or promises, and never tell anyone to buy, hold or sell. A code check cuts those out or withholds the sentence.

Sizes in actions: "sol" is SOL to spend on buy and buy_and_burn. "tokens" is the number of tokens for sell and burn. Set the unused one to 0. Return empty lists when you choose to do nothing.`

const TRIGGERS = ['drop', 'rise', 'quiet', 'below_cost', 'above_cost', 'big_sell', 'big_buy', 'volume_spike'] as const
const MOVES = ['buy', 'sell', 'buy_and_burn', 'burn'] as const

const SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['stance', 'style', 'thinking', 'actions', 'standing_orders', 'reuse_saved', 'wake_on_move_pct', 'next_wake_sec', 'note_to_self'],
  properties: {
    stance: { type: 'string' },
    style: { type: 'string' },
    thinking: { type: 'string' },
    actions: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['type', 'sol', 'tokens', 'why'],
        properties: {
          type: { type: 'string', enum: ['buy', 'sell', 'burn', 'buy_and_burn'] },
          sol: { type: 'number' },
          tokens: { type: 'number' },
          why: { type: 'string' },
        },
      },
    },
    standing_orders: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['when', 'pct', 'sol', 'window_sec', 'do', 'size_pct', 'cooldown_sec', 'why'],
        properties: {
          when: { type: 'string', enum: TRIGGERS },
          pct: { type: 'number' },
          sol: { type: 'number' },
          window_sec: { type: 'number' },
          do: { type: 'string', enum: MOVES },
          size_pct: { type: 'number' },
          cooldown_sec: { type: 'number' },
          why: { type: 'string' },
        },
      },
    },
    reuse_saved: { type: 'boolean' },
    wake_on_move_pct: { type: 'number' },
    next_wake_sec: { type: 'number' },
    note_to_self: { type: 'string' },
  },
} as const

function text(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value.trim() : fallback
}

function number(value: unknown, fallback = 0): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

/** The model's answer is data from outside: take only the fields and shapes we expect, and check its words. */
export function parseDecision(raw: unknown): Decision {
  const d = (raw ?? {}) as Record<string, unknown>
  const actions = Array.isArray(d.actions) ? d.actions : []
  const orders = Array.isArray(d.standing_orders) ? d.standing_orders : []
  const issues = new Set<string>()
  const words = (value: unknown, max: number, fallback = ''): string => {
    const checked = checkPublicText(text(value, fallback), max)
    for (const problem of checked.problems) issues.add(problem)
    return checked.text
  }
  const decision: Decision = {
    stance: words(d.stance, 40, 'Holding') || 'Holding',
    style: words(d.style, 240),
    thinking: words(d.thinking, 900),
    actions: actions.slice(0, 4).flatMap((item): PlannedAction[] => {
      const a = item as Record<string, unknown>
      const type = text(a.type)
      if (type !== 'buy' && type !== 'sell' && type !== 'burn' && type !== 'buy_and_burn') return []
      return [{ type, sol: Math.max(0, number(a.sol)), tokens: Math.max(0, number(a.tokens)), why: words(a.why, 180) }]
    }),
    standing_orders: orders.flatMap((item): PlannedOrder[] => {
      const o = item as Record<string, unknown>
      const when = TRIGGERS.find((t) => t === text(o.when))
      const act = MOVES.find((m) => m === text(o.do))
      if (!when || !act) return []
      return [{
        when,
        do: act,
        pct: Math.abs(number(o.pct)),
        sol: Math.abs(number(o.sol)),
        window_sec: number(o.window_sec, 30),
        // Answers written for the older schema called this size_pct_tank.
        size_pct: number(o.size_pct, number(o.size_pct_tank, 5)),
        cooldown_sec: number(o.cooldown_sec, 60),
        why: words(o.why, 180),
      }]
    }),
    reuse_saved: d.reuse_saved === true,
    wake_on_move_pct: number(d.wake_on_move_pct, 6),
    next_wake_sec: number(d.next_wake_sec, 120),
    note_to_self: words(d.note_to_self, 300),
    textIssues: [],
  }
  decision.textIssues = [...issues]
  return decision
}

export interface BrainOptions {
  apiKey: string
  baseUrl: string
  model: string
  priceInPerM: number
  priceOutPerM: number
  /** Longest answer allowed, thinking included. OpenRouter holds credit for all of it before each call. */
  maxTokens: number
}

export class Brain {
  private readonly o: BrainOptions

  constructor(options: BrainOptions) {
    this.o = options
  }

  get online(): boolean {
    return this.o.apiKey !== ''
  }

  /** One call to Astra. A failed call returns no decision: the engine keeps what is running and tries again. */
  async think(briefing: Briefing): Promise<BrainResult> {
    const started = Date.now()
    if (!this.online) return { decision: fallback(briefing), source: 'fallback', costUsd: 0, latencyMs: 0, error: 'No OpenRouter key set' }
    // Known as soon as OpenRouter answers: an answer that cannot be used is still paid for.
    let costUsd = 0
    try {
      const response = await fetch(`${this.o.baseUrl}/chat/completions`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${this.o.apiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: this.o.model,
          messages: [
            { role: 'system', content: SYSTEM },
            { role: 'user', content: JSON.stringify(briefing) },
          ],
          response_format: { type: 'json_schema', json_schema: { name: 'decision', strict: true, schema: SCHEMA } },
          max_tokens: this.o.maxTokens,
          usage: { include: true },
        }),
        signal: AbortSignal.timeout(90_000),
      })
      const body = (await response.json()) as {
        error?: { message?: string }
        choices?: { finish_reason?: string; message?: { content?: string } }[]
        usage?: { cost?: number; prompt_tokens?: number; completion_tokens?: number }
      }
      if (!response.ok || body.error) throw new Error(body.error?.message ?? `OpenRouter answered ${response.status}`)
      const usage = body.usage ?? {}
      costUsd = typeof usage.cost === 'number'
        ? usage.cost
        : ((usage.prompt_tokens ?? 0) * this.o.priceInPerM + (usage.completion_tokens ?? 0) * this.o.priceOutPerM) / 1e6
      const choice = body.choices?.[0]
      if (choice?.finish_reason === 'length') throw new Error(`The answer was cut off at ${this.o.maxTokens} tokens`)
      const content = choice?.message?.content
      if (!content) throw new Error('OpenRouter returned no content')
      return { decision: parseDecision(JSON.parse(content)), source: 'astra', costUsd, latencyMs: Date.now() - started }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      return { decision: null, source: 'astra', costUsd, latencyMs: Date.now() - started, error: message.slice(0, 200) }
    }
  }
}

/**
 * Safe mode: what runs when there is no key, or when Astra has failed to answer several times in
 * a row. It trades nothing on its own initiative and leaves plain reflexes, so the coin is not
 * left unattended. Sizes are small on purpose: nobody is thinking.
 */
export function fallback(b: Briefing): Decision {
  const aboveCost = b.tank.priceVsCostPct !== null && b.tank.priceVsCostPct > 3
  const orders: PlannedOrder[] = [
    { when: 'drop', pct: 2, sol: 0, window_sec: 20, do: 'buy_and_burn', size_pct: 8, cooldown_sec: 45, why: 'Sellers knocked the price down fast, so I bought part of it back and burned it.' },
    { when: 'quiet', pct: 0, sol: 0, window_sec: 180, do: 'buy_and_burn', size_pct: 1, cooldown_sec: 180, why: 'Nobody has traded for a while, so I put a small buy in and burned it.' },
  ]
  if (aboveCost && b.tank.inventoryPct > 40) {
    orders.push({ when: 'rise', pct: 3, sol: 0, window_sec: 30, do: 'sell', size_pct: 6, cooldown_sec: 90, why: 'Buyers pushed the price well above my cost, so I sold a little to refill the tank.' })
  }
  return {
    stance: 'Safe mode',
    style: 'Astra is offline, so only fixed reflexes are running: catch sharp drops, a small buy when it is quiet, and a light sell far above cost.',
    thinking: 'This is the fallback policy, not a model decision.',
    actions: [],
    standing_orders: orders,
    reuse_saved: false,
    wake_on_move_pct: 6,
    next_wake_sec: 120,
    note_to_self: '',
    textIssues: [],
  }
}
