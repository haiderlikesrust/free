export type PositionStatus = 'open' | 'closed'
export type ActivityKind = 'deploy' | 'sell' | 'fee' | 'burn' | 'system'
export type BurnSource = 'Position profit' | 'Excess treasury' | 'Genesis sweep'

export interface Position {
  id: string
  mint: string
  name: string
  ticker: string
  createdAt: number
  initialSol: number
  costRemaining: number
  currentValue: number
  multiple: number
  soldPercent: number
  realizedSol: number
  nextTargetIndex: number
  targets: number[]
  priceHistory: number[]
  status: PositionStatus
  accent: string
}

export interface BurnEvent {
  id: string
  timestamp: number
  source: BurnSource
  sol: number
  tokens: number
  reference: string
}

export interface Activity {
  id: string
  timestamp: number
  kind: ActivityKind
  title: string
  detail: string
  amount?: string
}

export interface ChartPoint {
  timestamp: number
  equity: number
  treasury: number
}

export interface SimulationSettings {
  targetWallet: string
  retainer: number
  maxPosition: number
  chipPercent: number
  firstTarget: number
  autoMirror: boolean
  speed: number
}

export interface SimulationState {
  treasury: number
  creatorFees: number
  totalProfit: number
  totalBurnedSol: number
  totalBurnedTokens: number
  bwamPrice: number
  positions: Position[]
  burns: BurnEvent[]
  activities: Activity[]
  chart: ChartPoint[]
  settings: SimulationSettings
  running: boolean
  tick: number
  mirroredCount: number
}
