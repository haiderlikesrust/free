import { useMemo, useState } from 'react'
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { ArrowDownRight, ArrowUpRight } from 'lucide-react'
import type { ChartPoint } from '@/types/simulation'

const ranges = [
  { label: '1H', points: 12 },
  { label: '1D', points: 24 },
  { label: '1W', points: 48 },
  { label: 'ALL', points: 96 },
]

export function PortfolioChart({ data }: { data: ChartPoint[] }) {
  const [range, setRange] = useState('1D')
  const visibleData = useMemo(() => {
    const count = ranges.find((item) => item.label === range)?.points ?? 24
    return data.slice(-count)
  }, [data, range])
  const first = visibleData[0]?.equity ?? 0
  const last = visibleData.at(-1)?.equity ?? 0
  const change = first ? ((last - first) / first) * 100 : 0
  const positive = change >= 0

  return (
    <section className="panel chart-panel" aria-labelledby="equity-title">
      <div className="panel-heading chart-heading">
        <div>
          <p className="section-label">PAPER EQUITY</p>
          <div className="chart-value-row">
            <h2 id="equity-title">{last.toFixed(2)} <span>SOL</span></h2>
            <span className={positive ? 'delta positive' : 'delta negative'}>
              {positive ? <ArrowUpRight size={14} /> : <ArrowDownRight size={14} />}
              {Math.abs(change).toFixed(2)}%
            </span>
          </div>
        </div>
        <div className="range-switch" aria-label="Chart time range">
          {ranges.map((item) => (
            <button
              type="button"
              key={item.label}
              className={range === item.label ? 'active' : ''}
              onClick={() => setRange(item.label)}
              aria-pressed={range === item.label}
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>
      <div className="chart-legend" aria-hidden="true">
        <span><i className="legend-line lime" />Total equity</span>
        <span><i className="legend-line gray" />Liquid treasury</span>
      </div>
      <div className="chart-wrap">
        <ResponsiveContainer width="100%" height="100%">
          <AreaChart data={visibleData} margin={{ top: 8, right: 4, left: -20, bottom: 0 }}>
            <defs>
              <linearGradient id="equityFill" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#c8f56a" stopOpacity={0.2} />
                <stop offset="95%" stopColor="#c8f56a" stopOpacity={0} />
              </linearGradient>
            </defs>
            <CartesianGrid stroke="#232a24" strokeDasharray="2 6" vertical={false} />
            <XAxis
              dataKey="timestamp"
              tickFormatter={(value) => new Date(value).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
              tick={{ fill: '#7f8d81', fontSize: 12, fontFamily: 'IBM Plex Mono' }}
              axisLine={false}
              tickLine={false}
              minTickGap={46}
              dy={8}
            />
            <YAxis
              tick={{ fill: '#7f8d81', fontSize: 12, fontFamily: 'IBM Plex Mono' }}
              axisLine={false}
              tickLine={false}
              tickFormatter={(value) => `${Number(value).toFixed(1)}`}
              domain={['dataMin - 1', 'dataMax + 1']}
            />
            <Tooltip
              cursor={{ stroke: '#53604f', strokeDasharray: '3 3' }}
              contentStyle={{ background: '#151a16', border: '1px solid #313a31', borderRadius: 8, color: '#eef4e9', fontFamily: 'IBM Plex Mono', fontSize: 12 }}
              labelFormatter={(value) => new Date(value).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
              formatter={(value, name) => [`${Number(value).toFixed(3)} SOL`, name === 'equity' ? 'Equity' : 'Treasury']}
            />
            <Area type="monotone" dataKey="equity" stroke="#c8f56a" strokeWidth={2} fill="url(#equityFill)" isAnimationActive={false} />
            <Area type="monotone" dataKey="treasury" stroke="#778374" strokeWidth={1.2} strokeDasharray="4 5" fill="transparent" isAnimationActive={false} />
          </AreaChart>
        </ResponsiveContainer>
      </div>
    </section>
  )
}
