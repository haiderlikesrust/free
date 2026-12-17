// Drives the real Engine with a fake market and a scripted brain, to prove the paths the live
// market will not produce on demand: open sizing, safety stops, missed answers, reflex triggers.
// Nothing touches the chain. Run: npx tsx engine/check-rules.mts   (takes about 35 seconds)
import { rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Engine } from './engine.ts'
import { OwnerLock } from './lock.ts'
import type { Briefing, Decision } from './brain.ts'
import type { HardLimits, Snapshot } from '../src/types/engine.ts'

const DIR = join(tmpdir(), 'freewill-check-rules')
rmSync(DIR, { recursive: true, force: true })
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

class FakeMarket {
  venue = 'pool' as const
  feePct = 1
  supply = 1_000_000_000
  solReserve = 100
  tokenReserve = 100_000_000 // price 1e-6
  failBuys = false
  failPoll = false
  pending: { side: 'buy' | 'sell'; sol: number; tokens: number; price: number }[] = []
  get price() { return this.solReserve / this.tokenReserve }
  get mcapSol() { return this.price * this.supply }
  setPrice(p: number) { this.tokenReserve = this.solReserve / p }
  traderTrade(side: 'buy' | 'sell', sol: number) { this.pending.push({ side, sol, tokens: sol / this.price, price: this.price }) }
  async poll() { if (this.failPoll) throw new Error('rpc down'); const out = this.pending; this.pending = []; return out }
  quoteBuy(sol: number) { const net = sol * 0.99; const tokens = (this.tokenReserve * net) / (this.solReserve + net); return { tokens, impactPct: ((this.solReserve + net) / (this.tokenReserve - tokens) / this.price - 1) * 100 } }
  quoteSell(tokens: number) { const gross = (this.solReserve * tokens) / (this.tokenReserve + tokens); return { sol: gross * 0.99, impactPct: (1 - (this.solReserve - gross) / (this.tokenReserve + tokens) / this.price) * 100 } }
  maxBuyForImpact(pct: number) { return (this.solReserve * (Math.sqrt(1 + pct / 100) - 1)) / 0.99 }
  maxSellForImpact(pct: number) { return this.tokenReserve * (1 / Math.sqrt(1 - pct / 100) - 1) }
  oneWallet = false
  coinCreator = ''
  wallet = { sol: 0, tokens: 0 }
  fees = 0
  async balances() { return { ...this.wallet } }
  async pendingFees() { return this.fees }
  async holders() { return null }
  async buy(sol: number) { if (this.failBuys) throw new Error('simulated send failure'); const q = this.quoteBuy(sol); return { sol, tokens: q.tokens, price: sol / q.tokens, sig: '' } }
  async sell(tokens: number) { const q = this.quoteSell(tokens); return { sol: q.sol, tokens, price: q.sol / tokens, sig: '' } }
  async burn() { return '' }
  /** Payments to the AI wallet. lost: it lands but is never confirmed. fail: it does not land. */
  sent: number[] = []
  tries = 0
  sendMode: 'ok' | 'lost' | 'fail' = 'ok'
  async sendAiShare(sol: number) {
    this.tries += 1
    if (this.sendMode === 'fail') throw new Error('simulated send failure')
    this.sent.push(sol)
    this.wallet.sol -= sol
    if (this.sendMode === 'lost') throw new Error('simulated lost confirmation')
    return 'sig'
  }
  async claimFees() {
    if (!this.fees) return null
    const total = this.fees
    this.fees = 0
    this.wallet.sol += total
    return { engineSol: total * 0.8, aiSol: total * 0.2, sig: '' }
  }
}

const LIMITS: HardLimits = {
  reserveSol: 0.05, maxSellPctOfTank: 20, maxSellImpactPct: 2, hourlySellX: 1, minReversalPct: 1.5, reversalWindowSec: 300,
  noSellBelowCost: true, maxTradesPerMin: 6, maxStandingOrders: 6, minWakeSec: 1, maxWakeSec: 1, aiDailyBudgetUsd: 1000, aiSharePct: 20, aiSendAtSol: 0,
  crashPausePct: 35, crashPauseSec: 900, dailyLossPct: 25,
}
const decide = (d: Partial<Decision>): Decision => ({ stance: 'Test', style: 'test', thinking: 't', actions: [], standing_orders: [], reuse_saved: false, wake_on_move_pct: 25, next_wake_sec: 1, note_to_self: '', textIssues: [], ...d })

/** The brain answers with whatever the test queued; with nothing queued it keeps the running strategy as saved. */
function make(name: string, o: { armed?: boolean; claimEverySec?: number; aiSendAtSol?: number; aiRetryMs?: number; crashPauseSec?: number; maxWakeSec?: number } = {}) {
  const market = new FakeMarket()
  const queue: Decision[] = []
  const briefings: Briefing[] = []
  const t = { market, queue, briefings, outage: false, stance: 'Test', engine: null as unknown as Engine, snap: () => t.engine.snapshot() as Snapshot,
    say(d: Partial<Decision>) { queue.push(decide(d)) },
    /** Queues a decision and waits until the brain has been asked for it and the engine has acted on it. */
    async ask(d: Partial<Decision>) { const before = briefings.length; t.say(d); await until(() => briefings.length > before && queue.length === 0); await sleep(250) },
  }
  const brain = { online: true, think: async (bf: Briefing) => {
    briefings.push(bf)
    if (t.outage) return { decision: null, source: 'astra' as const, costUsd: 0, latencyMs: 1, error: 'scripted outage' }
    const d = queue.shift() ?? decide({ stance: t.stance, reuse_saved: true })
    t.stance = d.stance
    return { decision: d, source: 'astra' as const, costUsd: 0.001, latencyMs: 1 }
  } }
  t.engine = new Engine(market as never, brain as never, { usd: 100, change1hPct: null, change24hPct: null } as never, { ...LIMITS, aiSendAtSol: o.aiSendAtSol ?? 0, crashPauseSec: o.crashPauseSec ?? LIMITS.crashPauseSec, maxWakeSec: o.maxWakeSec ?? LIMITS.maxWakeSec }, {
    armed: o.armed ?? false, coinName: 'T', ticker: 'T', mint: name, model: 'test', walletAddress: '', aiWalletAddress: '', rehearsalTankSol: 5, rehearsalFeesSolPerHour: 0,
    aiRetryMs: o.aiRetryMs, minClaimSol: 0.1, claimEverySec: o.claimEverySec ?? 3600, pollMs: 25, stateFile: `${DIR}/${name}.json`,
  })
  return t
}

async function until(cond: () => boolean, ms = 8000) {
  const end = Date.now() + ms
  while (!cond() && Date.now() < end) await sleep(40)
  return cond()
}

const results: [string, boolean, string][] = []
const check = (name: string, ok: boolean, detail = '') => { results.push([name, ok, detail]) }
const rules = (s: Snapshot) => s.rejections.map((r) => r.rule)
const HOLD = { type: 'buy' as const, tokens: 0 }
const BURN = { type: 'buy_and_burn' as const, tokens: 0 }

async function lossStop() {
  const t = make('loss')
  t.say({ stance: 'Loss', actions: [{ ...HOLD, sol: 4, why: 'hold' }] })
  await t.engine.start()
  await until(() => t.snap().actions.length > 0)
  check('open budget: one 4 SOL buy from a 5 SOL tank went through uncut', t.snap().actions.some((x) => x.kind === 'buy' && Math.abs(x.sol - 4) < 1e-6), JSON.stringify(t.snap().actions.map((x) => [x.kind, x.sol])))
  t.market.setPrice(t.market.price * 0.67)
  await until(() => t.snap().stats.stops.some((x) => x.key === 'loss'), 3000)
  let s = t.snap()
  check('loss stop trips after a 33% fall on a held position', s.stats.stops.some((x) => x.key === 'loss'), JSON.stringify(s.stats.stops.map((x) => x.key)) + ' trading ' + s.stats.tradingSol.toFixed(3))
  check('crash stop stays clear at -33%', !s.stats.stops.some((x) => x.key === 'crash'))
  await t.ask({ stance: 'Loss', actions: [{ ...HOLD, sol: 0.1, why: 'more to hold' }, { ...BURN, sol: 0.1, why: 'burn' }, { type: 'sell', sol: 0, tokens: 500_000, why: 'sell under cost' }] })
  s = t.snap()
  check('loss stop refuses a buy to hold', s.rejections.some((r) => r.rule === 'Daily loss stop' && r.attempted.startsWith('buy with')), rules(s).join(' | '))
  check('loss stop still lets buy-and-burn through', s.actions.some((x) => x.kind === 'buy' && x.andBurn === true))
  check('sell under cost is refused', rules(s).includes('Never below cost'), rules(s).join(' | '))
  const tradingBefore = s.stats.tradingSol
  await t.ask({ stance: 'Loss', actions: [{ ...BURN, sol: 0.5, why: 'burn more' }, { type: 'burn', sol: 0, tokens: 1_000_000, why: 'burn held' }] })
  s = t.snap()
  check('burning 0.5 SOL and a million held tokens is booked as burned, not as a trading loss', Math.abs(s.stats.tradingSol - tradingBefore) < 0.02 && s.stats.burnedSol > 1.1, `trading ${tradingBefore.toFixed(4)} -> ${s.stats.tradingSol.toFixed(4)}, burnedSol ${s.stats.burnedSol.toFixed(3)}`)
  const bf = t.briefings[t.briefings.length - 1]
  check('briefing tells Astra the stop and what is blocked', bf.safetyStops.some((x) => x.name === 'Daily loss stop') && bf.canDoNow.blocked.some((x) => x.startsWith('buy (to hold)')) && bf.canDoNow.buySol > 0, JSON.stringify(bf.canDoNow))
}

async function crashStop() {
  const t = make('crash')
  t.say({ stance: 'Crash' })
  await t.engine.start()
  await sleep(600)
  t.market.setPrice(t.market.price * 0.6)
  await until(() => t.snap().stats.stops.some((x) => x.key === 'crash'), 3000)
  check('crash stop trips on a 40% fall', t.snap().stats.stops.some((x) => x.key === 'crash'), JSON.stringify(t.snap().stats.stops))
  await t.ask({ stance: 'Crash', actions: [{ ...BURN, sol: 1, why: 'catch it' }, { ...HOLD, sol: 1, why: 'catch it' }] })
  const s = t.snap()
  check('crash stop refuses buy-and-burn and buy', s.rejections.filter((r) => r.rule === 'Crash stop').length === 3, rules(s).join(' | '))
  check('crash stop wakes Astra', s.thoughts.some((x) => x.trigger.startsWith('A safety stop tripped')), s.thoughts.map((x) => x.trigger).join(' | '))
  check('nothing was bought during the crash', !s.actions.some((x) => x.kind === 'buy'))
}

async function failures() {
  const t = make('fail')
  t.market.failBuys = true
  t.say({ stance: 'Fail', actions: [{ ...BURN, sol: 0.1, why: 'a' }, { ...BURN, sol: 0.1, why: 'b' }, { ...BURN, sol: 0.1, why: 'c' }] })
  await t.engine.start()
  await until(() => t.snap().stats.stops.some((x) => x.key === 'failures'), 3000)
  check('three failed sends trip the failures stop', t.snap().stats.stops.some((x) => x.key === 'failures'), rules(t.snap()).join(' | '))
  await t.ask({ stance: 'Fail', actions: [{ ...BURN, sol: 0.1, why: 'd' }] })
  check('moves are refused while it is tripped', rules(t.snap()).includes('Failing transactions'), rules(t.snap()).join(' | '))
}

async function missed() {
  const t = make('missed')
  t.say({ stance: 'Keeper', standing_orders: [{ when: 'drop', pct: 5, sol: 0, window_sec: 30, do: 'buy', size_pct: 10, cooldown_sec: 60, why: 'dip' }] })
  await t.engine.start()
  await until(() => t.snap().stats.stance === 'Keeper')
  t.outage = true
  const count = () => t.snap().thoughts.filter((x) => x.source === 'missed').length
  await until(() => count() === 1)
  let s = t.snap()
  check('one missed answer keeps the strategy and its reflexes', s.stats.stance === 'Keeper' && s.orders.length === 1 && s.orders[0].when === 'drop' && s.stats.astra === 'retrying', `stance ${s.stats.stance} orders ${s.orders.length} astra ${s.stats.astra}`)
  await until(() => count() === 3)
  s = t.snap()
  check('three in a row still keep it', count() === 3 && s.stats.stance === 'Keeper' && s.orders.length === 1, `missed ${count()} stance ${s.stats.stance}`)
  await until(() => t.snap().stats.stance === 'Safe mode', 4000)
  s = t.snap()
  check('the fourth miss in a row hands over to Safe mode', s.stats.stance === 'Safe mode' && s.stats.astra === 'offline', `stance ${s.stats.stance} astra ${s.stats.astra}`)
  t.market.setPrice(t.market.price * 0.97)
  await until(() => t.snap().actions.some((x) => x.kind === 'buy' && x.strategy === 'Safe mode'), 26_000) // its drop reflex looks 20s back, so it needs that much history first
  const safeMoves = t.snap().actions.filter((x) => x.strategy === 'Safe mode').length
  t.outage = false
  await until(() => t.snap().stats.stance === 'Keeper', 6000)
  const told = t.briefings[t.briefings.length - 1]
  check('what Safe mode did is not counted as Astra\'s own record', safeMoves > 0 && told.yourMoves.length === 0 && told.scorecard.buys.count === 0, `safe ${safeMoves} told ${JSON.stringify(told.yourMoves)}`)
  s = t.snap()
  check('Astra takes back control when it answers again', s.stats.stance === 'Keeper' && s.stats.astra === 'ok' && s.orders.length === 1 && s.orders[0].when === 'drop', `stance ${s.stats.stance} astra ${s.stats.astra} orders ${s.orders.map((o) => o.when)}`)
}

async function reflexes() {
  const t = make('reflex')
  t.say({ stance: 'Reflexes', standing_orders: [
    { when: 'big_sell', pct: 0, sol: 0.5, window_sec: 0, do: 'buy', size_pct: 50, cooldown_sec: 600, why: 'absorb' },
    { when: 'above_cost', pct: 3, sol: 0, window_sec: 0, do: 'sell', size_pct: 100, cooldown_sec: 600, why: 'take profit' },
    { when: 'below_cost', pct: 5, sol: 0, window_sec: 0, do: 'burn', size_pct: 100, cooldown_sec: 600, why: 'burn the bag' },
    { when: 'volume_spike', pct: 0, sol: 3, window_sec: 60, do: 'buy_and_burn', size_pct: 100, cooldown_sec: 600, why: 'join' },
    { when: 'big_buy', pct: 0, sol: 50, window_sec: 0, do: 'burn', size_pct: 10, cooldown_sec: 600, why: 'never' },
  ] })
  await t.engine.start()
  await until(() => t.snap().orders.length === 5)
  t.market.traderTrade('sell', 0.3)
  await sleep(300)
  check('a 0.3 SOL sell does not set off the 0.5 SOL big_sell reflex', !t.snap().actions.some((x) => x.kind === 'buy'))
  t.market.traderTrade('sell', 0.8)
  await until(() => t.snap().actions.some((x) => x.kind === 'buy'), 2000)
  await sleep(150)
  let s = t.snap()
  const buy = s.actions.find((x) => x.kind === 'buy')
  check('big_sell reflex buys 50% of spendable SOL', !!buy && Math.abs(buy.sol - 2.475) < 0.001 && buy.source === 'order', JSON.stringify(buy))
  check('a reflex that cannot act shows why it waits', s.orders.find((o) => o.when === 'above_cost')?.waiting === 'the price is under its cost after the fee', JSON.stringify(s.orders.map((o) => [o.when, o.waiting])))
  t.market.setPrice(t.market.price * 1.1)
  await until(() => t.snap().actions.some((x) => x.kind === 'sell'), 2000)
  s = t.snap()
  const sell = s.actions.find((x) => x.kind === 'sell')
  check('above_cost reflex sells, cut to the 20% sell cap', !!sell && rules(s).includes('Sell size (cut)') && sell.sol < 1.1, JSON.stringify(sell) + ' ' + rules(s).join(' | '))
  t.market.setPrice(t.market.price * 0.85)
  await until(() => t.snap().actions.some((x) => x.kind === 'burn'), 2000)
  s = t.snap()
  const burn = s.actions.find((x) => x.kind === 'burn' && x.source === 'order')
  check('below_cost reflex burns every held token', !!burn && s.stats.tankTokens < 1, JSON.stringify(burn) + ' tokens left ' + s.stats.tankTokens)
  const before = t.briefings.length
  await until(() => t.briefings.length > before, 3000)
  const bf = t.briefings[t.briefings.length - 1]
  check('briefing carries the record of its own moves', bf.yourMoves.length === 3 && bf.yourMoves.map((m) => m.kind).join() === 'buy,sell,burn' && bf.standingOrders.find((o) => o.when === 'big_sell')?.fired === 1, JSON.stringify(bf.yourMoves.map((m) => [m.kind, m.by, m.nowVsThenPct])))
  t.market.traderTrade('buy', 1.5)
  await sleep(100)
  t.market.traderTrade('sell', 1.6)
  await until(() => t.snap().actions.some((x) => x.kind === 'buy' && x.andBurn), 2000)
  s = t.snap()
  const spike = s.actions.find((x) => x.kind === 'buy' && x.andBurn)
  check('volume_spike reflex spends 100% of spendable SOL on a buy-and-burn', !!spike && s.stats.spendableSol < 0.001, JSON.stringify(spike) + ' spendable ' + s.stats.spendableSol)
  check('the 50 SOL big_buy reflex never fired', (s.orders.find((o) => o.when === 'big_buy')?.fired ?? 1) === 0)
  await until(() => t.snap().stats.stance === 'Waiting for fees', 3000)
  s = t.snap()
  const asked = t.briefings.length
  await sleep(2500)
  check('a spent tank stops paying for thoughts', s.stats.stance === 'Waiting for fees' && s.stats.funded === false && t.briefings.length === asked, `stance ${s.stats.stance} funded ${s.stats.funded} thoughts while empty ${t.briefings.length - asked}`)
  check('reflex counts survive each new thought', (s.orders.find((o) => o.when === 'big_sell')?.fired ?? 0) === 1, s.orders.map((o) => `${o.when}:${o.fired}`).join(' '))
}

async function stale() {
  const t = make('stale')
  t.say({ stance: 'Stale' })
  await t.engine.start()
  await sleep(500)
  t.market.failPoll = true
  await sleep(31500)
  check('30s without a fresh price trips the stale-data stop', t.snap().stats.stops.some((x) => x.key === 'stale'), JSON.stringify(t.snap().stats.stops.map((x) => x.key)))
  t.market.failPoll = false
  await sleep(400)
  check('and it lifts when a price arrives', !t.snap().stats.stops.some((x) => x.key === 'stale'))
}

/** An update: the new server waits for the lock, the old one stops and saves, the new one carries on from that state. */
async function handOver() {
  const dir = join(DIR, 'handover')
  const old = make('handover/coin')
  const oldLock = new OwnerLock(dir, () => {})
  await oldLock.acquire(() => {})
  old.say({ stance: 'Before', actions: [{ ...HOLD, sol: 2, why: 'hold' }] })
  await old.engine.start()
  await until(() => old.snap().actions.length > 0)

  const next = make('handover/coin')
  const nextLock = new OwnerLock(dir, () => {})
  let waited = false
  let owned = false
  const taking = nextLock.acquire(() => { waited = true }).then(() => { owned = true })
  await sleep(700)
  check('a second server waits as a standby while the first owns the engine', waited && !owned)

  const started = Date.now()
  await old.engine.stop()
  oldLock.release()
  await taking
  const took = Date.now() - started
  await next.engine.start()
  await sleep(200)
  const before = old.snap()
  const after = next.snap()
  check('the standby takes over within a second of the hand-over', owned && took < 1000, `${took}ms`)
  check('the new server carries on from the old one\'s saved state', after.actions.length === before.actions.length && Math.abs(after.stats.tankTokens - before.stats.tankTokens) < 1 && after.stats.tankTokens > 0 && after.stats.stance === 'Before', `actions ${after.actions.length}/${before.actions.length} tokens ${after.stats.tankTokens}/${before.stats.tankTokens} stance ${after.stats.stance}`)
  const moves = before.actions.length
  old.say({ stance: 'Before', actions: [{ ...BURN, sol: 0.5, why: 'late' }] })
  await sleep(1500)
  check('the stopped engine makes no further move', old.snap().actions.length === moves && !old.engine.alive)
  nextLock.release()
}

/** One wallet: the AI's share of the fees stays in it, set aside; SOL the owner takes out is not a trading loss. */
async function oneWallet() {
  const m = make('one-wallet', { armed: true, claimEverySec: 0.1 })
  m.market.oneWallet = true
  m.market.wallet = { sol: 2, tokens: 0 }
  await m.engine.start()
  const near = (a: number, b: number) => Math.abs(a - b) < 0.002
  let s = m.snap().stats
  check('one wallet: what the wallet holds at the start is the tank, not a profit', near(s.tankSol, 2) && near(s.pnlSol, 0), `tank ${s.tankSol} pnl ${s.pnlSol}`)

  m.market.fees = 1
  await until(() => near(m.snap().stats.aiReserveSol ?? 0, 0.2))
  s = m.snap().stats
  check('one wallet: 20% of a claim is set aside for the AI and the tank cannot spend it', near(s.aiReserveSol ?? 0, 0.2) && near(s.tankSol, 2.8) && near(s.feesToAiSol, 0.2) && s.oneWallet === true, `reserve ${s.aiReserveSol} tank ${s.tankSol}`)

  m.market.wallet.sol -= 0.15
  await until(() => near(m.snap().stats.aiReserveSol ?? 0, 0.05), 20_000)
  s = m.snap().stats
  check('one wallet: SOL the owner takes out comes off the AI reserve first', near(s.aiReserveSol ?? 0, 0.05) && near(s.tankSol, 2.8) && near(s.pnlSol, 0), `reserve ${s.aiReserveSol} tank ${s.tankSol} pnl ${s.pnlSol}`)

  m.market.wallet.sol -= 0.5
  await until(() => near(m.snap().stats.tankSol, 2.35), 20_000)
  s = m.snap().stats
  check('one wallet: taking out more than the reserve shrinks the tank without counting as a trading loss', near(s.aiReserveSol ?? 0, 0) && near(s.tankSol, 2.35) && near(s.pnlSol, 0) && s.stops.length === 0, `reserve ${s.aiReserveSol} tank ${s.tankSol} pnl ${s.pnlSol}`)
}

/** Two wallets: the AI's share builds up and is sent once it reaches the mark, and never twice. */
async function aiWallet() {
  const near = (a: number, b: number) => Math.abs(a - b) < 0.002
  const a = make('ai-wallet', { armed: true, claimEverySec: 0.1, aiSendAtSol: 0.1 })
  a.market.wallet = { sol: 2, tokens: 0 }
  await a.engine.start()
  a.market.fees = 0.3
  await until(() => near(a.snap().stats.aiReserveSol ?? 0, 0.06))
  await sleep(500)
  let s = a.snap().stats
  check('AI wallet: 0.06 SOL is under the mark, so it is set aside and not sent', a.market.tries === 0 && near(s.aiReserveSol ?? 0, 0.06) && near(s.tankSol, 2.24), `tries ${a.market.tries} reserve ${s.aiReserveSol} tank ${s.tankSol}`)
  a.market.fees = 0.2
  await until(() => a.snap().actions.some((x) => x.kind === 'pay'))
  await sleep(500)
  s = a.snap().stats
  check('AI wallet: at 0.1 SOL all of it is sent, once, and the tank is untouched', a.market.sent.length === 1 && near(a.market.sent[0], 0.1) && near(s.aiReserveSol ?? 0, 0) && near(s.aiSentSol ?? 0, 0.1) && near(s.tankSol, 2.4) && near(s.pnlSol, 0), `sent ${a.market.sent} reserve ${s.aiReserveSol} tank ${s.tankSol} pnl ${s.pnlSol}`)

  const b = make('ai-lost', { armed: true, claimEverySec: 0.1, aiSendAtSol: 0.1 })
  b.market.wallet = { sol: 2, tokens: 0 }
  b.market.sendMode = 'lost'
  await b.engine.start()
  b.market.fees = 1
  await until(() => b.market.tries > 0)
  b.market.sendMode = 'ok'
  // The books on disk right after the send: what a server that crashed here would start from.
  const c = make('ai-lost', { armed: true, claimEverySec: 0.1, aiSendAtSol: 0.1 })
  c.market.wallet = { ...b.market.wallet }
  await c.engine.start()
  await until(() => near(b.snap().stats.aiReserveSol ?? 0, 0) && near(c.snap().stats.aiReserveSol ?? 0, 0), 20_000)
  s = b.snap().stats
  check('AI wallet: a payment that landed without a confirmation is not sent again', b.market.tries === 1 && near(s.aiReserveSol ?? 0, 0) && near(s.tankSol, 2.8) && near(s.pnlSol, 0), `tries ${b.market.tries} reserve ${s.aiReserveSol} tank ${s.tankSol} pnl ${s.pnlSol}`)
  s = c.snap().stats
  check('AI wallet: a server that restarts right after that payment does not send it again', c.market.tries === 0 && near(s.aiReserveSol ?? 0, 0) && near(s.tankSol, 2.8), `tries ${c.market.tries} reserve ${s.aiReserveSol} tank ${s.tankSol}`)

  const d = make('ai-fail', { armed: true, claimEverySec: 0.1, aiSendAtSol: 0.1, aiRetryMs: 1500 })
  d.market.wallet = { sol: 2, tokens: 0 }
  d.market.sendMode = 'fail'
  await d.engine.start()
  d.market.fees = 1
  await until(() => d.market.tries > 0)
  await sleep(700)
  const early = d.market.tries
  d.market.sendMode = 'ok'
  await until(() => d.market.sent.length > 0)
  await sleep(400)
  s = d.snap().stats
  check('AI wallet: a payment that failed waits, then is sent once', early === 1 && d.market.sent.length === 1 && near(d.market.sent[0], 0.2) && near(s.aiReserveSol ?? 0, 0) && near(s.tankSol, 2.8), `early ${early} sent ${d.market.sent} reserve ${s.aiReserveSol} tank ${s.tankSol}`)
}

/** Astra may sleep through a pause it cannot act in, but not past the end of it. */
async function liftedStop() {
  const t = make('lift', { crashPauseSec: 3, maxWakeSec: 900 })
  const sleepy = { stance: 'Crash Watch', next_wake_sec: 900, wake_on_move_pct: 25 }
  t.say(sleepy)
  await t.engine.start()
  await until(() => t.briefings.length === 1)
  const price = t.market.price
  for (let i = 0; i < 3; i += 1) t.say(sleepy)
  t.market.setPrice(price * 0.6)
  await until(() => t.snap().stats.stops.some((x) => x.key === 'crash'))
  await until(() => t.snap().thoughts.some((x) => x.trigger.startsWith('A safety stop tripped') || x.trigger.startsWith('Price moved')))
  t.market.setPrice(price * 0.9)
  const back = Date.now()
  await until(() => t.snap().stats.stops.length === 0)
  const paused = Date.now() - back
  const woke = await until(() => t.snap().thoughts.some((x) => x.trigger === 'A safety stop lifted: Crash stop'), 4000)
  check('crash stop: it holds for its full pause after the price comes back', paused > 2300, `${paused}ms`)
  check('crash stop: Astra is woken when it lifts instead of sleeping on for 15 minutes', woke, t.snap().thoughts.map((x) => x.trigger).join(' | '))
}

/** A sell that clears the average cost but not the fee is still a loss. */
async function sellCost() {
  const t = make('sell-cost')
  t.say({ stance: 'Round trip', actions: [{ ...HOLD, sol: 0.5, why: 'hold' }] })
  await t.engine.start()
  await until(() => t.snap().stats.tankTokens > 0)
  const cost = t.snap().stats.avgCost
  t.market.setPrice(cost * 1.005)
  const sell = { type: 'sell' as const, sol: 0, tokens: 100_000, why: 'take profit' }
  await t.ask({ stance: 'Round trip', actions: [sell] })
  let s = t.snap()
  const bf = t.briefings[t.briefings.length - 1]
  check('a sell 0.5% above cost is refused while the fee is 1%', !s.actions.some((x) => x.kind === 'sell') && rules(s).includes('Never below cost') && bf.tank.sellBreakEvenPct === 1.01, `${rules(s).join(' | ')} break-even ${bf.tank.sellBreakEvenPct}`)
  t.market.setPrice(cost * 1.05)
  await t.ask({ stance: 'Round trip', actions: [sell] })
  s = t.snap()
  const sold = s.actions.find((x) => x.kind === 'sell')
  check('a sell 5% above cost goes through and earns after fees', !!sold && sold.sol > sold.tokens * cost, JSON.stringify(sold))
}

const quiet = console.error
console.error = () => {}
await Promise.all([lossStop(), crashStop(), failures(), missed(), reflexes(), stale(), handOver(), oneWallet(), aiWallet(), liftedStop(), sellCost()])
console.error = quiet
let bad = 0
for (const [name, ok, detail] of results) { if (!ok) bad += 1; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `\n      ${detail}`}`) }
console.log(`\n${results.length - bad}/${results.length} passed`)
process.exit(bad ? 1 : 0)
