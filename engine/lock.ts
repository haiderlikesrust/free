import { randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { hostname } from 'node:os'
import { join } from 'node:path'

/** An owner that has not refreshed the lock for this long is taken for dead. */
const STALE_MS = 15_000
const BEAT_MS = 2_000
const RETRY_MS = 250

interface Stamp {
  owner: string
  host: string
  pid: number
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

function running(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM'
  }
}

/**
 * Only one engine may trade. During an update the new server starts while the old one is still
 * running, and both see the same data folder, so the right to run the engine is a lock file in
 * that folder. The new server waits for it as a standby; the old one gives it up when it is told
 * to stop. An owner that dies without giving it up is replaced after 15 seconds of silence.
 */
export class OwnerLock {
  private readonly file: string
  private readonly me: Stamp = { owner: randomUUID().slice(0, 12), host: hostname(), pid: process.pid }
  private beat: NodeJS.Timeout | null = null
  private held = false

  constructor(dir: string, private readonly onLost: () => void) {
    mkdirSync(dir, { recursive: true })
    this.file = join(dir, 'engine.lock')
  }

  private read(): Stamp | null {
    try {
      return JSON.parse(readFileSync(this.file, 'utf8')) as Stamp
    } catch {
      return null
    }
  }

  private create(): boolean {
    try {
      writeFileSync(this.file, JSON.stringify(this.me), { flag: 'wx' })
      return true
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EEXIST') return false
      throw error
    }
  }

  private tryTake(): boolean {
    if (this.create()) return true
    let silentFor: number
    try {
      silentFor = Date.now() - statSync(this.file).mtimeMs
    } catch {
      // Released between the two looks: the next try takes it.
      return false
    }
    const owner = this.read()
    // On this machine a dead process is known at once; across containers only silence tells.
    const dead = silentFor > STALE_MS || (owner !== null && owner.host === this.me.host && !running(owner.pid))
    if (!dead) return false
    // Move the dead owner's file aside first: of two servers waiting, only one rename succeeds.
    const aside = `${this.file}.${this.me.owner}.stale`
    try {
      renameSync(this.file, aside)
      rmSync(aside, { force: true })
    } catch {
      return false
    }
    return this.create()
  }

  /** Resolves once this server owns the lock. `waiting` is called once if it has to wait. */
  async acquire(waiting: () => void): Promise<void> {
    let told = false
    while (!this.tryTake()) {
      if (!told) {
        told = true
        waiting()
      }
      await sleep(RETRY_MS)
    }
    this.held = true
    this.beat = setInterval(() => this.refresh(), BEAT_MS)
  }

  /** Shows the lock is still alive, and notices if another server has taken it. */
  private refresh(): void {
    if (!this.held) return
    const owner = this.read()
    if (owner && owner.owner !== this.me.owner) {
      this.held = false
      if (this.beat) clearInterval(this.beat)
      this.onLost()
      return
    }
    try {
      const next = `${this.file}.${this.me.owner}.tmp`
      writeFileSync(next, JSON.stringify(this.me))
      renameSync(next, this.file)
    } catch (error) {
      console.error('[lock] could not refresh:', error instanceof Error ? error.message : error)
    }
  }

  release(): void {
    if (this.beat) clearInterval(this.beat)
    if (!this.held) return
    this.held = false
    if (this.read()?.owner === this.me.owner) rmSync(this.file, { force: true })
  }
}
