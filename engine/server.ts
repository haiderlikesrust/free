import { existsSync, readFileSync, statSync } from 'node:fs'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { extname, join, normalize, resolve, sep } from 'node:path'
import type { HardLimits, NotLaunched } from '../src/types/engine.ts'
import type { Engine } from './engine.ts'

/**
 * standby: waiting for the running server to hand over the engine (an update in progress).
 * starting: owns the engine, reading the chain. active: trading. stopping: handing over.
 * waiting: no coin is set, so there is no engine; the desk says the coin has not launched.
 */
export type ServerState = 'standby' | 'starting' | 'active' | 'waiting' | 'stopping'

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.txt': 'text/plain; charset=utf-8',
  '.map': 'application/json',
}

/** How long a request waits for a standby to take over before it is told to retry. */
const HANDOVER_WAIT_MS = 20_000
const MAX_STREAMS = 2000

export interface ServeOptions {
  port: number
  host: string
  /** The built desk (vite's dist). Empty or missing: API only, as in development. */
  staticDir: string
  build: string
  mode: 'live' | 'unarmed'
  /** What the How it works page shows before there is an engine to ask. */
  limits: HardLimits
  model: string
}

export interface DeskServer {
  setState(state: ServerState): void
  attach(engine: Engine): void
  close(): Promise<void>
}

/**
 * One server: the desk's files, its read-only API and the health check. Nothing here can pause,
 * wake or steer the engine. It listens before the engine runs, so a new version can report
 * "standby" while the old one is still trading.
 */
export function serve(o: ServeOptions): DeskServer {
  let state: ServerState = 'standby'
  let engine: Engine | null = null
  let waiters: (() => void)[] = []
  const streams = new Set<ServerResponse>()
  const root = o.staticDir && existsSync(join(o.staticDir, 'index.html')) ? resolve(o.staticDir) : ''

  const json = (res: ServerResponse, status: number, body: unknown) => {
    res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' })
    res.end(JSON.stringify(body))
  }

  /** The engine once this server is active; null if the hand-over takes too long or the client leaves. */
  const whenActive = (req: IncomingMessage): Promise<Engine | null> => {
    if (state === 'active' && engine) return Promise.resolve(engine)
    if (state === 'stopping' || state === 'waiting') return Promise.resolve(null)
    return new Promise((done) => {
      const finish = (value: Engine | null) => {
        clearTimeout(timer)
        waiters = waiters.filter((w) => w !== ready)
        done(value)
      }
      const ready = () => finish(state === 'active' ? engine : null)
      const timer = setTimeout(() => finish(null), HANDOVER_WAIT_MS)
      waiters.push(ready)
      req.on('close', () => finish(null))
    })
  }

  const file = (res: ServerResponse, path: string, cache: string) => {
    res.writeHead(200, { 'Content-Type': TYPES[extname(path)] ?? 'application/octet-stream', 'Cache-Control': cache, 'X-Content-Type-Options': 'nosniff' })
    res.end(readFileSync(path))
  }

  const page = (res: ServerResponse, pathname: string) => {
    if (!root) return json(res, 404, { error: 'not found' })
    let wanted: string
    try {
      wanted = normalize(join(root, decodeURIComponent(pathname)))
    } catch {
      return json(res, 400, { error: 'bad path' })
    }
    // Nothing outside the built desk is ever served.
    if (wanted !== root && !wanted.startsWith(root + sep)) return json(res, 404, { error: 'not found' })
    if (wanted !== root && existsSync(wanted) && statSync(wanted).isFile()) {
      // Vite names everything under assets/ by its content, so those files never change.
      return file(res, wanted, pathname.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'public, max-age=300')
    }
    if (extname(pathname)) return json(res, 404, { error: 'not found' })
    // Any other path is a page of the app.
    file(res, join(root, 'index.html'), 'no-cache')
  }

  const server: Server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost')
    if (req.method !== 'GET' && req.method !== 'HEAD') return json(res, 405, { error: 'read-only' })

    if (url.pathname === '/api/health') {
      // A standby is healthy: that is what lets the old version be stopped. An active server is
      // healthy while its loop keeps turning.
      const ok = state === 'standby' || state === 'starting' || state === 'waiting' || (state === 'active' && engine !== null && engine.alive)
      return json(res, ok ? 200 : 503, { ok, state, mode: o.mode, build: o.build })
    }

    if (url.pathname === '/api/snapshot') {
      return void whenActive(req).then((ready) => {
        if (res.destroyed) return
        if (state === 'waiting') return json(res, 200, { launched: false, limits: o.limits, model: o.model, mode: o.mode, build: o.build } satisfies NotLaunched)
        if (!ready) return json(res, 503, { error: 'starting, try again' })
        json(res, 200, { ...ready.snapshot(), build: o.build })
      })
    }

    if (url.pathname === '/api/stream') {
      return void whenActive(req).then((ready) => {
        if (res.destroyed) return
        if (!ready || streams.size >= MAX_STREAMS) return json(res, 503, { error: 'starting, try again' })
        res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' })
        res.write(': connected\n\n')
        streams.add(res)
        const unsubscribe = ready.subscribe((event) => res.write(`data: ${JSON.stringify(event)}\n\n`))
        req.on('close', () => {
          unsubscribe()
          streams.delete(res)
        })
      })
    }

    if (url.pathname.startsWith('/api/')) return json(res, 404, { error: 'not found' })
    page(res, url.pathname)
  })

  server.listen(o.port, o.host, () => console.log(`[server] listening on http://${o.host}:${o.port}${root ? ', serving the desk' : ' (API only)'}`))

  return {
    setState(next) {
      state = next
      if (state === 'active' || state === 'waiting' || state === 'stopping') for (const ready of [...waiters]) ready()
    },
    attach(running) {
      engine = running
    },
    /** Ends the live streams, so open pages reconnect to the new version, and stops listening. */
    close() {
      for (const stream of streams) stream.end()
      return new Promise((done) => {
        server.close(() => done())
        server.closeIdleConnections()
        setTimeout(() => {
          server.closeAllConnections()
          done()
        }, 1500).unref()
      })
    },
  }
}
