import { useEffect, useMemo, useState } from 'react'
import {
  Activity,
  ArrowRight,
  BookOpen,
  Check,
  Coins,
  Copy,
  Flame,
  LayoutDashboard,
  Landmark,
  Menu,
  Pause,
  Play,
  Plus,
  Repeat2,
  Settings2,
  TrendingUp,
  X,
} from 'lucide-react'
import { Toaster, toast } from 'sonner'
import { useSimulation } from '@/hooks/use-simulation'
import { formatTokens, shortAddress } from '@/lib/simulation'
import { PortfolioChart } from '@/components/PortfolioChart'
import { PositionBook } from '@/components/PositionBook'
import { ActivityFeed } from '@/components/ActivityFeed'
import { TreasuryFlow } from '@/components/TreasuryFlow'
import { BurnLedger } from '@/components/BurnLedger'
import { SettingsDialog } from '@/components/SettingsDialog'

type View = 'overview' | 'mirrors' | 'treasury' | 'burns'

const navigation = [
  { id: 'overview' as const, label: 'Overview', icon: LayoutDashboard },
  { id: 'mirrors' as const, label: 'Mirror book', icon: Repeat2 },
  { id: 'treasury' as const, label: 'Treasury', icon: Landmark },
  { id: 'burns' as const, label: 'Burn ledger', icon: Flame },
]

function LogoMark() {
  return (
    <svg className="logo-mark" viewBox="0 0 38 38" role="img" aria-label="BWAM Mirror logo">
      <path d="M5 5h12v12H5zM21 5h12v5H21zM21 14h12v3H21zM5 21h5v12H5zM14 21h3v12h-3zM21 21h12v12H21z" fill="currentColor" />
      <path d="M10 10h3v3h-3zM25 25h4v4h-4z" fill="#10150f" />
    </svg>
  )
}

function MetricCard({ label, value, unit, detail, icon: Icon, tone = '' }: {
  label: string
  value: string
  unit?: string
  detail: string
  icon: typeof Coins
  tone?: string
}) {
  return (
    <article className={`metric-card ${tone}`}>
      <div className="metric-top"><span>{label}</span><Icon size={17} /></div>
      <strong className="mono">{value} {unit && <small>{unit}</small>}</strong>
      <p>{detail}</p>
    </article>
  )
}

export default function Home() {
  const { state, toggleRunning, mirrorNow, updateSettings, setSpeed, reset } = useSimulation()
  const [view, setView] = useState<View>('overview')
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [mobileNavOpen, setMobileNavOpen] = useState(false)
  const [copied, setCopied] = useState(false)

  const openPositions = useMemo(() => state.positions.filter((position) => position.status === 'open'), [state.positions])
  const deployedValue = openPositions.reduce((sum, position) => sum + position.currentValue, 0)
  const unrealized = openPositions.reduce((sum, position) => sum + Math.max(0, position.currentValue - position.costRemaining), 0)
  const equity = state.treasury + deployedValue
  const available = Math.max(0, state.treasury - state.settings.retainer)

  useEffect(() => {
    const close = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMobileNavOpen(false)
    }
    window.addEventListener('keydown', close)
    return () => window.removeEventListener('keydown', close)
  }, [])

  const navigate = (next: View) => {
    setView(next)
    setMobileNavOpen(false)
    window.scrollTo({ top: 0, behavior: 'auto' })
  }

  const copyWallet = async () => {
    try {
      await navigator.clipboard.writeText(state.settings.targetWallet)
      setCopied(true)
      toast.success('Public wallet address copied')
      window.setTimeout(() => setCopied(false), 1800)
    } catch {
      toast.error('Clipboard access is unavailable in this browser')
    }
  }

  const handleMirror = () => {
    const buy = Math.min(state.settings.maxPosition, available)
    mirrorNow()
    if (buy < 0.05) {
      toast.error('Reserve protected — not enough liquid paper SOL')
    } else {
      toast.success(`Synthetic launch mirrored with ${buy.toFixed(2)} SOL`)
    }
  }

  const pageTitle = navigation.find((item) => item.id === view)?.label ?? 'Overview'

  return (
    <div className="app-shell">
      <Toaster position="bottom-right" theme="dark" toastOptions={{ style: { background: '#171c17', border: '1px solid #323b30', color: '#eef4e9' } }} />
      <aside className={`sidebar ${mobileNavOpen ? 'mobile-open' : ''}`}>
        <div className="brand">
          <LogoMark />
          <div><strong>BWAM</strong><span>MIRROR / PAPER</span></div>
          <button type="button" className="mobile-close icon-button" onClick={() => setMobileNavOpen(false)} aria-label="Close navigation"><X size={20} /></button>
        </div>
        <div className="network-chip"><span className="status-dot" />PAPER NETWORK <b>v1.0</b></div>
        <nav className="main-nav" aria-label="Main navigation">
          <span className="nav-label">WORKSPACE</span>
          {navigation.map((item) => (
            <button type="button" key={item.id} className={view === item.id ? 'active' : ''} onClick={() => navigate(item.id)} aria-current={view === item.id ? 'page' : undefined}>
              <item.icon size={18} /><span>{item.label}</span>{item.id === 'mirrors' && <b>{openPositions.length}</b>}
            </button>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <div className="sidebar-rule">
            <div><span>Position ceiling</span><b className="mono">{state.settings.maxPosition.toFixed(1)} SOL</b></div>
            <div><span>Retainer</span><b className="mono">{state.settings.retainer.toFixed(1)} SOL</b></div>
            <div><span>Chip size</span><b className="mono">{state.settings.chipPercent}%</b></div>
          </div>
          <button type="button" className="sidebar-settings" onClick={() => { setSettingsOpen(true); setMobileNavOpen(false) }}><Settings2 size={17} /> Protocol settings <ArrowRight size={15} /></button>
          <div className="simulation-note"><span>SIMULATION ONLY</span><p>No keys. No real swaps.<br />No financial exposure.</p></div>
        </div>
      </aside>
      {mobileNavOpen && <button type="button" className="nav-backdrop" aria-label="Close navigation" onClick={() => setMobileNavOpen(false)} />}

      <main className="main-content">
        <header className="topbar">
          <div className="mobile-brand"><button type="button" className="icon-button" onClick={() => setMobileNavOpen(true)} aria-label="Open navigation"><Menu size={21} /></button><LogoMark /><strong>BWAM</strong></div>
          <div className="breadcrumb"><span>PAPER DESK</span><b>/</b><strong>{pageTitle.toUpperCase()}</strong></div>
          <div className="topbar-actions">
            <button type="button" className="wallet-pill" onClick={copyWallet} title="Copy public target wallet">
              <span className="wallet-ident" />
              <span className="mono">{shortAddress(state.settings.targetWallet)}</span>
              {copied ? <Check size={14} /> : <Copy size={14} />}
            </button>
            <div className="speed-control" aria-label="Simulation speed">
              {[1, 4, 12].map((speed) => <button type="button" key={speed} className={state.settings.speed === speed ? 'active' : ''} onClick={() => setSpeed(speed)} aria-pressed={state.settings.speed === speed}>{speed}×</button>)}
            </div>
            <button type="button" className="icon-button settings-button" onClick={() => setSettingsOpen(true)} aria-label="Open protocol settings"><Settings2 size={19} /></button>
          </div>
        </header>

        <div className="page-content">
          <section className="page-intro">
            <div>
              <div className="eyebrow"><span className={state.running ? 'status-dot' : 'status-dot paused'} />{state.running ? 'SYNTHETIC FEED RUNNING' : 'SIMULATION PAUSED'}</div>
              <h1>{view === 'overview' ? 'Mirror desk' : view === 'mirrors' ? 'Mirror book' : view === 'treasury' ? 'Treasury router' : 'Burn ledger'}</h1>
              <p>{view === 'overview' ? 'Synthetic Pump.fun launches. Automated paper strategy. Zero market exposure.' : view === 'mirrors' ? 'Every simulated target deployment, mirrored 1:1 into the paper book.' : view === 'treasury' ? 'Creator fees fund the next launch. Reserve and buyback rules do the rest.' : 'A transparent record of every simulated BWAM buyback and supply reduction.'}</p>
            </div>
            <div className="intro-actions">
              <button type="button" className="button secondary run-button" onClick={toggleRunning}>{state.running ? <Pause size={16} /> : <Play size={16} />}{state.running ? 'Pause' : 'Resume'}</button>
              <button type="button" className="button primary" onClick={handleMirror}><Plus size={17} />Mirror a launch</button>
            </div>
          </section>

          {view === 'overview' && (
            <>
              <div className="metrics-grid">
                <MetricCard label="Liquid treasury" value={state.treasury.toFixed(2)} unit="SOL" detail={`${available.toFixed(2)} SOL available above reserve`} icon={Landmark} />
                <MetricCard label="Creator fees" value={state.creatorFees.toFixed(2)} unit="SOL" detail="Lifetime simulated fees collected" icon={Coins} />
                <MetricCard label="Paper profit" value={`+${(state.totalProfit + unrealized).toFixed(2)}`} unit="SOL" detail={`${state.totalProfit.toFixed(2)} realized · ${unrealized.toFixed(2)} open`} icon={TrendingUp} tone="profit-metric" />
                <MetricCard label="BWAM burned" value={formatTokens(state.totalBurnedTokens)} detail={`${state.totalBurnedSol.toFixed(2)} SOL in paper buybacks`} icon={Flame} tone="burn-metric" />
              </div>
              <div className="overview-grid">
                <PortfolioChart data={state.chart} />
                <TreasuryFlow state={state} />
              </div>
              <div className="lower-grid">
                <PositionBook positions={state.positions} />
                <ActivityFeed activities={state.activities} />
              </div>
            </>
          )}

          {view === 'mirrors' && (
            <>
              <div className="metrics-grid three-metrics">
                <MetricCard label="Mirrored launches" value={state.mirroredCount.toString()} detail="Synthetic 1:1 target events" icon={Repeat2} />
                <MetricCard label="Open paper value" value={deployedValue.toFixed(2)} unit="SOL" detail={`${openPositions.length} active mirrored positions`} icon={Activity} />
                <MetricCard label="Total equity" value={equity.toFixed(2)} unit="SOL" detail="Liquid treasury + open paper value" icon={BookOpen} tone="profit-metric" />
              </div>
              <PositionBook positions={state.positions} expanded />
              <ActivityFeed activities={state.activities} limit={20} title="Full mirror stream" />
            </>
          )}

          {view === 'treasury' && (
            <>
              <div className="metrics-grid three-metrics">
                <MetricCard label="Liquid treasury" value={state.treasury.toFixed(2)} unit="SOL" detail={`${state.settings.retainer.toFixed(2)} SOL protected retainer`} icon={Landmark} />
                <MetricCard label="Next dev buy" value={Math.min(available, state.settings.maxPosition).toFixed(2)} unit="SOL" detail={`Hard ceiling ${state.settings.maxPosition.toFixed(2)} SOL`} icon={Repeat2} />
                <MetricCard label="Creator fees" value={state.creatorFees.toFixed(2)} unit="SOL" detail="Synthetic lifetime inflow" icon={Coins} tone="profit-metric" />
              </div>
              <div className="treasury-page-grid">
                <TreasuryFlow state={state} />
                <section className="panel capital-manifest">
                  <div className="panel-heading"><div><p className="section-label">ROUTING MANIFEST</p><h2>Where every SOL goes</h2></div></div>
                  <ol>
                    <li><span>01</span><div><strong>Protect the retainer</strong><p>{state.settings.retainer.toFixed(2)} SOL always remains liquid. A mirrored buy can only use cash above this floor.</p></div></li>
                    <li><span>02</span><div><strong>Fund the next paper dev buy</strong><p>Creator fees accumulate until the treasury can fund {state.settings.maxPosition.toFixed(2)} SOL. Before then, all available cash is used.</p></div></li>
                    <li><span>03</span><div><strong>Take profit in chips</strong><p>At each target, {state.settings.chipPercent}% of the remaining paper position is sold. Principal returns to treasury.</p></div></li>
                    <li><span>04</span><div><strong>Buy back and burn BWAM</strong><p>Net profit and cash above the {state.settings.maxPosition + state.settings.retainer} SOL ceiling purchase simulated BWAM that is permanently burned.</p></div></li>
                  </ol>
                </section>
              </div>
              <ActivityFeed activities={state.activities.filter((item) => ['fee', 'sell', 'system'].includes(item.kind))} limit={20} title="Capital activity" />
            </>
          )}

          {view === 'burns' && <BurnLedger burns={state.burns} bwamPrice={state.bwamPrice} />}

          <footer className="app-footer"><span>BWAM MIRROR / SYNTHETIC MARKET SIMULATOR</span><span>Not connected to Pump.fun · Not financial advice</span></footer>
        </div>
      </main>

      {settingsOpen && <SettingsDialog
        open={settingsOpen}
        onOpenChange={setSettingsOpen}
        settings={state.settings}
        onSave={(settings) => { updateSettings(settings); toast.success('Paper protocol rules updated') }}
        onReset={() => { reset(); toast.success('Paper simulation reset to genesis') }}
      />}
    </div>
  )
}
