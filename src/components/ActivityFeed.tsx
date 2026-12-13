import { ArrowDownToLine, ArrowUpRight, Coins, Flame, Radio, ShieldCheck } from 'lucide-react'
import type { Activity, ActivityKind } from '@/types/simulation'

const icons: Record<ActivityKind, typeof Radio> = {
  deploy: ArrowDownToLine,
  sell: ArrowUpRight,
  fee: Coins,
  burn: Flame,
  system: ShieldCheck,
}

function timeAgo(timestamp: number) {
  const seconds = Math.max(0, Math.floor((Date.now() - timestamp) / 1000))
  if (seconds < 60) return `${seconds || 1}s`
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return `${minutes}m`
  return `${Math.floor(minutes / 60)}h`
}

export function ActivityFeed({ activities, limit = 7, title = 'Mirror stream' }: { activities: Activity[]; limit?: number; title?: string }) {
  return (
    <section className="panel activity-panel" aria-labelledby="activity-title">
      <div className="panel-heading">
        <div>
          <p className="section-label">EVENT LOG</p>
          <h2 id="activity-title">{title}</h2>
        </div>
        <span className="stream-badge"><i />AUTO</span>
      </div>
      <div className="activity-list">
        {activities.slice(0, limit).map((item) => {
          const Icon = icons[item.kind]
          return (
            <article className="activity-item" key={item.id}>
              <span className={`activity-icon ${item.kind}`}><Icon size={15} /></span>
              <div className="activity-copy">
                <strong>{item.title}</strong>
                <span>{item.detail}</span>
              </div>
              <div className="activity-meta">
                {item.amount && <b className="mono">{item.amount}</b>}
                <span className="mono">{timeAgo(item.timestamp)}</span>
              </div>
            </article>
          )
        })}
      </div>
    </section>
  )
}
