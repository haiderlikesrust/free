import { useEffect, useState } from 'react'
import type { NotLaunched, Snapshot, StreamEvent } from '@/types/engine'

/** Set when the page is built (vite.config.ts). 'dev' when running from source. */
declare const __BUILD_ID__: string
const RELOADED = 'freewill-reloaded-for'

const KEEP = { bars: 7200, trades: 400, actions: 500, rejections: 200, thoughts: 200 }

function push<T>(list: T[], item: T, keep: number): T[] {
  const next = list.length >= keep ? list.slice(list.length - keep + 1) : list.slice()
  next.push(item)
  return next
}

function apply(state: Snapshot, event: StreamEvent): Snapshot {
  switch (event.type) {
    case 'stats':
      return { ...state, stats: event.stats }
    case 'bar': {
      const last = state.bars[state.bars.length - 1]
      if (last && last.t === event.bar.t) return { ...state, bars: [...state.bars.slice(0, -1), event.bar] }
      return { ...state, bars: push(state.bars, event.bar, KEEP.bars) }
    }
    case 'trade':
      return { ...state, trades: push(state.trades, event.trade, KEEP.trades) }
    case 'action':
      return { ...state, actions: push(state.actions, event.action, KEEP.actions) }
    case 'reject':
      return { ...state, rejections: push(state.rejections, event.rejection, KEEP.rejections) }
    case 'orders':
      return { ...state, orders: event.orders }
    case 'thought':
      return { ...state, thoughts: push(state.thoughts, event.thought, KEEP.thoughts) }
    case 'strategies':
      return { ...state, strategies: event.strategies }
  }
}

/** Live state of the engine: one snapshot, then a stream of what changes. Read-only. */
export function useEngine() {
  const [state, setState] = useState<Snapshot | null>(null)
  // Set while the server has no coin to run. There is no stream then: the page asks again now and then.
  const [notLaunched, setNotLaunched] = useState<NotLaunched | null>(null)
  const [connected, setConnected] = useState(false)
  // True once a first attempt to reach the server has failed. Until then the page is only loading.
  const [unreachable, setUnreachable] = useState(false)

  useEffect(() => {
    let stream: EventSource | null = null
    let retry: number | undefined
    let stopped = false

    const connect = async () => {
      try {
        const response = await fetch('/api/snapshot')
        if (!response.ok) throw new Error('engine not reachable')
        const snapshot = (await response.json()) as Snapshot | NotLaunched
        if (stopped) return
        // The server was updated while this page was open: load the new page, once, so old code
        // never reads data shaped for the new one.
        if (snapshot.build && snapshot.build !== __BUILD_ID__ && sessionStorage.getItem(RELOADED) !== snapshot.build) {
          sessionStorage.setItem(RELOADED, snapshot.build)
          window.location.reload()
          return
        }
        if ('launched' in snapshot) {
          setState(null)
          setNotLaunched(snapshot)
          setUnreachable(false)
          retry = window.setTimeout(connect, 10_000)
          return
        }
        setNotLaunched(null)
        setState(snapshot)
        setConnected(true)
        setUnreachable(false)
        stream = new EventSource('/api/stream')
        stream.onmessage = (message) => {
          const event = JSON.parse(message.data) as StreamEvent
          setState((current) => (current ? apply(current, event) : current))
        }
        stream.onerror = () => {
          stream?.close()
          setConnected(false)
          retry = window.setTimeout(connect, 3000)
        }
      } catch {
        if (stopped) return
        setConnected(false)
        setUnreachable(true)
        retry = window.setTimeout(connect, 3000)
      }
    }

    void connect()
    return () => {
      stopped = true
      stream?.close()
      window.clearTimeout(retry)
    }
  }, [])

  return { state, notLaunched, connected, unreachable, local: __BUILD_ID__ === 'dev' }
}
