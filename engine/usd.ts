/** SOL price in USD, from the first public source that answers. Refreshed in the background. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- each source has its own JSON shape
const SOURCES: { name: string; url: string; read: (body: any) => unknown }[] = [
  // pump.fun's own price, so the desk's dollars match what pump.fun shows. Skipped when it says it is stale.
  { name: 'pump.fun', url: 'https://frontend-api-v3.pump.fun/sol-price', read: (b) => (b?.stale ? undefined : b?.solPrice) },
  {
    name: 'jupiter',
    url: 'https://lite-api.jup.ag/price/v3?ids=So11111111111111111111111111111111111111112',
    read: (b) => b?.So11111111111111111111111111111111111111112?.usdPrice,
  },
  { name: 'coinbase', url: 'https://api.coinbase.com/v2/prices/SOL-USD/spot', read: (b) => b?.data?.amount },
  { name: 'kraken', url: 'https://api.kraken.com/0/public/Ticker?pair=SOLUSD', read: (b) => b?.result?.SOLUSD?.c?.[0] },
]

const TREND_URL = 'https://api.coingecko.com/api/v3/simple/price?ids=solana&vs_currencies=usd&include_24hr_change=true'

export class SolPrice {
  usd = 0
  /** SOL's change over 24 hours, from CoinGecko; null until it answers. */
  change24hPct: number | null = null
  /** The engine's own samples, two hours of them, for the one-hour change. */
  private history: { t: number; usd: number }[] = []
  private lastTrendAt = 0

  /** SOL's change over the last hour; null until the engine has watched that long. */
  get change1hPct(): number | null {
    const target = Date.now() - 3_600_000
    const first = this.history[0]
    if (!first || first.t > target || !this.usd) return null
    let base = first
    for (const sample of this.history) {
      if (sample.t > target) break
      base = sample
    }
    return (this.usd / base.usd - 1) * 100
  }

  private async refreshTrend(): Promise<void> {
    this.lastTrendAt = Date.now()
    try {
      const response = await fetch(TREND_URL, { signal: AbortSignal.timeout(6000) })
      if (!response.ok) return
      const body = (await response.json()) as { solana?: { usd_24h_change?: number } }
      const change = Number(body.solana?.usd_24h_change)
      if (Number.isFinite(change)) this.change24hPct = change
    } catch {
      // The trend is extra context; the engine runs without it.
    }
  }

  async refresh(): Promise<void> {
    if (Date.now() - this.lastTrendAt > 600_000) void this.refreshTrend()
    for (const source of SOURCES) {
      try {
        const response = await fetch(source.url, { signal: AbortSignal.timeout(6000) })
        if (!response.ok) continue
        const price = Number(source.read(await response.json()))
        if (Number.isFinite(price) && price > 0) {
          this.usd = price
          this.history.push({ t: Date.now(), usd: price })
          if (this.history.length > 300) this.history.shift()
          return
        }
      } catch {
        // Try the next source.
      }
    }
  }

  async start(everyMs = 30_000): Promise<void> {
    await this.refresh()
    setInterval(() => void this.refresh(), everyMs).unref()
  }
}
