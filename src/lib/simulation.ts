import type {
  Activity,
  BurnEvent,
  BurnSource,
  Position,
  SimulationSettings,
  SimulationState,
} from '@/types/simulation'

export const DEFAULT_WALLET = 'bwamJzztZsepfkteWRChggmXuiiCQvpLqPietdNfSXa'

export const DEFAULT_SETTINGS: SimulationSettings = {
  targetWallet: DEFAULT_WALLET,
  retainer: 2,
  maxPosition: 8,
  chipPercent: 25,
  firstTarget: 20,
  autoMirror: true,
  speed: 1,
}

const TOKEN_NAMES = [
  ['Neural Shiba', 'NSHIB'],
  ['Based Pigeon', 'COO'],
  ['Terminal Cat', 'TCAT'],
  ['Solana Roomba', 'ROOMBA'],
  ['Infinite GM', 'IGM'],
  ['Byte Wizard', 'WIZ'],
  ['Liquid Frog', 'LFROG'],
  ['Agent Orange', 'AGENT'],
  ['Moon Invoice', 'INVOICE'],
  ['Synthetic Dog', 'SYDOG'],
  ['Charm Cannon', 'CHARM'],
  ['Pixel Current', 'PIXEL'],
]

const ACCENTS = ['#c8f56a', '#78dcca', '#f2b66d', '#90aef5', '#e893b7']
const now = () => Date.now()
const uid = (prefix: string) => `${prefix}_${now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))
const round = (value: number) => Math.round(value * 1000000) / 1000000

function activity(
  kind: Activity['kind'],
  title: string,
  detail: string,
  amount?: string,
  timestamp = now(),
): Activity {
  return { id: uid('act'), kind, title, detail, amount, timestamp }
}

function targetsFrom(firstTarget: number) {
  return [firstTarget, firstTarget * 2.25, firstTarget * 4, firstTarget * 6]
}

function seedPosition(
  id: string,
  name: string,
  ticker: string,
  initialSol: number,
  costRemaining: number,
  multiple: number,
  realizedSol: number,
  nextTargetIndex: number,
  status: Position['status'],
  accent: string,
  ageMinutes: number,
): Position {
  const soldPercent = status === 'closed' ? 100 : (1 - costRemaining / initialSol) * 100
  return {
    id,
    mint: `${ticker.toLowerCase()}${Math.random().toString(36).slice(2, 9)}pump`,
    name,
    ticker,
    createdAt: now() - ageMinutes * 60_000,
    initialSol,
    costRemaining,
    currentValue: status === 'closed' ? 0 : round(costRemaining * multiple),
    multiple,
    soldPercent,
    realizedSol,
    nextTargetIndex,
    targets: targetsFrom(20),
    priceHistory: Array.from({ length: 20 }, (_, index) =>
      round(multiple * (0.78 + index * 0.012 + Math.sin(index * 1.4) * 0.05)),
    ),
    status,
    accent,
  }
}

export function createInitialState(): SimulationState {
  const positions = [
    seedPosition('pos_ncat', 'Nebula Cat', 'NCAT', 3.2, 1.6, 2.025, 3.6, 2, 'open', ACCENTS[0], 4),
    seedPosition('pos_bfrog', 'Based Frog', 'BFROG', 2.4, 2.4, 1.18, 0, 0, 'open', ACCENTS[1], 8),
    seedPosition('pos_dream', 'Terminal Dream', 'DREAM', 1.8, 1.35, 0.75, 0.56, 1, 'open', ACCENTS[2], 13),
    seedPosition('pos_gm', 'GM Terminal', 'GMT', 2, 0, 1.56, 3.12, 4, 'closed', ACCENTS[3], 26),
  ]
  const treasury = 6.84
  const chart = Array.from({ length: 36 }, (_, index) => ({
    timestamp: now() - (35 - index) * 60_000,
    treasury: round(5.2 + index * 0.047),
    equity: round(11.85 + index * 0.059 + Math.sin(index * 0.7) * 0.36),
  }))
  chart[chart.length - 1] = {
    timestamp: now(),
    treasury,
    equity: round(treasury + positions.reduce((sum, position) => sum + position.currentValue, 0)),
  }

  const burns: BurnEvent[] = [
    { id: 'burn_1', timestamp: now() - 7 * 60_000, source: 'Position profit', sol: 1.58, tokens: 376190.48, reference: 'NCAT chip 02' },
    { id: 'burn_2', timestamp: now() - 16 * 60_000, source: 'Excess treasury', sol: 0.86, tokens: 204761.9, reference: 'Treasury sweep' },
    { id: 'burn_3', timestamp: now() - 31 * 60_000, source: 'Position profit', sol: 1.24, tokens: 295238.1, reference: 'GMT final chip' },
  ]

  return {
    treasury,
    creatorFees: 11.42,
    totalProfit: 4.32,
    totalBurnedSol: 3.68,
    totalBurnedTokens: 876190.48,
    bwamPrice: 0.0042,
    positions,
    burns,
    activities: [
      activity('burn', 'BWAM bought back & burned', '376,190 BWAM removed from paper supply', '1.58 SOL', now() - 7 * 60_000),
      activity('sell', 'NCAT profit chip executed', '25% of remaining paper position sold at +45%', '+1.42 SOL', now() - 7 * 60_000),
      activity('fee', 'Creator fees collected', 'Fees routed to the simulated treasury', '+0.18 SOL', now() - 11 * 60_000),
      activity('deploy', 'BFROG mirrored 1:1', 'Synthetic dev buy filled · 2.40 SOL', '2.40 SOL', now() - 13 * 60_000),
      activity('system', 'Paper network initialized', 'No wallet keys or real transactions connected', undefined, now() - 34 * 60_000),
    ],
    chart,
    settings: { ...DEFAULT_SETTINGS },
    running: true,
    tick: 0,
    mirroredCount: 247,
  }
}

function burn(
  state: SimulationState,
  sol: number,
  source: BurnSource,
  reference: string,
  timestamp: number,
): SimulationState {
  if (sol <= 0.000001) return state
  const tokens = sol / state.bwamPrice
  const burnEvent: BurnEvent = {
    id: uid('burn'),
    timestamp,
    source,
    sol: round(sol),
    tokens: round(tokens),
    reference,
  }
  return {
    ...state,
    totalBurnedSol: round(state.totalBurnedSol + sol),
    totalBurnedTokens: round(state.totalBurnedTokens + tokens),
    bwamPrice: round(state.bwamPrice * (1 + Math.min(sol / 5000, 0.0015))),
    burns: [burnEvent, ...state.burns].slice(0, 60),
    activities: [
      activity('burn', 'BWAM bought back & burned', `${formatTokens(tokens)} BWAM removed · ${reference}`, `${sol.toFixed(2)} SOL`, timestamp),
      ...state.activities,
    ].slice(0, 60),
  }
}

function sellChip(position: Position, state: SimulationState, timestamp: number): { position: Position; state: SimulationState } {
  const isFinalTarget = position.nextTargetIndex === position.targets.length - 1
  const fraction = isFinalTarget ? 1 : state.settings.chipPercent / 100
  const gross = position.currentValue * fraction
  const basis = position.costRemaining * fraction
  const profit = Math.max(0, gross - basis)
  const remainingCost = Math.max(0, position.costRemaining - basis)
  const closed = isFinalTarget || remainingCost < 0.0001
  const updated: Position = {
    ...position,
    costRemaining: remainingCost,
    currentValue: closed ? 0 : round(position.currentValue - gross),
    soldPercent: closed ? 100 : (1 - remainingCost / position.initialSol) * 100,
    realizedSol: round(position.realizedSol + gross),
    nextTargetIndex: position.nextTargetIndex + 1,
    status: closed ? 'closed' : 'open',
  }

  let nextState: SimulationState = {
    ...state,
    treasury: round(state.treasury + gross - profit),
    totalProfit: round(state.totalProfit + profit),
    activities: [
      activity(
        'sell',
        `${position.ticker} ${closed ? 'final chip' : `chip ${String(position.nextTargetIndex + 1).padStart(2, '0')}`} executed`,
        `${Math.round(fraction * 100)}% of remaining position sold at +${position.targets[position.nextTargetIndex].toFixed(0)}% target`,
        `+${profit.toFixed(2)} SOL profit`,
        timestamp,
      ),
      ...state.activities,
    ].slice(0, 60),
  }
  nextState = burn(nextState, profit, 'Position profit', `${position.ticker} profit chip`, timestamp)
  return { position: updated, state: nextState }
}

export function advanceSimulation(previous: SimulationState): SimulationState {
  const timestamp = now()
  let state: SimulationState = {
    ...previous,
    tick: previous.tick + 1,
    positions: previous.positions.map((position) => {
      if (position.status === 'closed') return position
      const shock = Math.random() < 0.07 ? (Math.random() - 0.35) * 0.42 : 0
      const movement = (Math.random() - 0.465) * 0.105 + shock
      const multiple = clamp(position.multiple * (1 + movement), 0.12, 12)
      return {
        ...position,
        multiple,
        currentValue: round(position.costRemaining * multiple),
        priceHistory: [...position.priceHistory.slice(-19), multiple],
      }
    }),
  }

  const feeIncome = state.positions.reduce(
    (sum, position) => sum + (position.status === 'open' ? 0.002 + Math.random() * 0.007 : 0),
    0,
  )
  state = {
    ...state,
    treasury: round(state.treasury + feeIncome),
    creatorFees: round(state.creatorFees + feeIncome),
  }

  const updatedPositions: Position[] = []
  for (const position of state.positions) {
    if (
      position.status === 'open' &&
      position.nextTargetIndex < position.targets.length &&
      (position.multiple - 1) * 100 >= position.targets[position.nextTargetIndex]
    ) {
      const result = sellChip(position, state, timestamp)
      updatedPositions.push(result.position)
      state = result.state
    } else {
      updatedPositions.push(position)
    }
  }
  state = { ...state, positions: updatedPositions }

  const treasuryCeiling = state.settings.maxPosition + state.settings.retainer
  const excess = state.treasury - treasuryCeiling
  if (excess > 0.0001) {
    state = { ...state, treasury: treasuryCeiling }
    state = burn(state, excess, 'Excess treasury', 'Treasury ceiling sweep', timestamp)
  }

  const equity = state.treasury + state.positions.reduce((sum, position) => sum + position.currentValue, 0)
  state = {
    ...state,
    chart: [...state.chart.slice(-95), { timestamp, treasury: state.treasury, equity: round(equity) }],
  }

  if (state.settings.autoMirror && state.tick % 7 === 0) {
    state = mirrorDeployment(state)
  }
  return state
}

export function mirrorDeployment(previous: SimulationState): SimulationState {
  const timestamp = now()
  const available = Math.max(0, previous.treasury - previous.settings.retainer)
  const buy = round(Math.min(previous.settings.maxPosition, available))
  if (buy < 0.05) {
    return {
      ...previous,
      activities: [
        activity('system', 'Mirror skipped · reserve protected', 'Available treasury is below the 0.05 SOL paper minimum', undefined, timestamp),
        ...previous.activities,
      ].slice(0, 60),
    }
  }

  const [name, ticker] = TOKEN_NAMES[Math.floor(Math.random() * TOKEN_NAMES.length)]
  const position = seedPosition(
    uid('pos'),
    name,
    ticker,
    buy,
    buy,
    1,
    0,
    0,
    'open',
    ACCENTS[Math.floor(Math.random() * ACCENTS.length)],
    0,
  )
  position.targets = targetsFrom(previous.settings.firstTarget)
  position.createdAt = timestamp
  position.priceHistory = Array.from({ length: 20 }, () => 1)

  return {
    ...previous,
    treasury: round(previous.treasury - buy),
    positions: [position, ...previous.positions].slice(0, 40),
    mirroredCount: previous.mirroredCount + 1,
    activities: [
      activity('deploy', `${ticker} mirrored 1:1`, `${name} · synthetic dev buy filled at ${buy.toFixed(2)} SOL`, `${buy.toFixed(2)} SOL`, timestamp),
      ...previous.activities,
    ].slice(0, 60),
  }
}

export function formatTokens(value: number) {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(2)}M`
  if (value >= 1_000) return `${(value / 1_000).toFixed(1)}K`
  return value.toFixed(0)
}

export function shortAddress(address: string, start = 6, end = 6) {
  return `${address.slice(0, start)}…${address.slice(-end)}`
}
