import { join } from 'node:path'
import { Brain } from './brain.ts'
import { config, limits } from './config.ts'
import { Engine } from './engine.ts'
import { OwnerLock } from './lock.ts'
import { PumpMarket } from './pump.ts'
import { serve } from './server.ts'
import { SolPrice } from './usd.ts'

const market = new PumpMarket({
  rpcUrl: config.rpcUrl,
  mint: config.mint,
  wallet: config.wallet,
  keypair: config.keypair,
  armed: config.armed,
  aiWallet: config.aiWallet,
  feeMode: config.feeMode,
  slippagePct: config.slippagePct,
  priorityMicroLamports: config.priorityMicroLamports,
  aiSharePct: limits.aiSharePct,
})

const brain = new Brain({
  apiKey: config.openrouterKey,
  baseUrl: config.astraBaseUrl,
  model: config.model,
  priceInPerM: config.priceInPerM,
  priceOutPerM: config.priceOutPerM,
})

const mint = config.mint.toBase58()
const solPrice = new SolPrice()
const engine = new Engine(market, brain, solPrice, limits, {
  armed: config.armed,
  coinName: config.coinName,
  ticker: config.ticker,
  mint,
  model: config.model,
  walletAddress: config.wallet?.toBase58() ?? '',
  aiWalletAddress: config.aiWallet?.toBase58() ?? '',
  rehearsalTankSol: config.rehearsalTankSol,
  rehearsalFeesSolPerHour: config.rehearsalFeesSolPerHour,
  minClaimSol: config.minClaimSol,
  claimEverySec: config.claimEverySec,
  pollMs: config.pollMs,
  stateFile: join(config.dataDir, `${mint}.json`),
})

console.log(`[engine] coin ${mint}, build ${config.build}`)
console.log(`[engine] ${config.armed ? 'ARMED: transactions will be sent' : 'unarmed: transactions are simulated, none is sent'}`)
console.log(`[engine] brain: ${brain.online ? config.model : 'no OpenRouter key, fallback policy only'}`)

// The server answers from the first moment, so a new version can say "standby" while the old
// one is still trading. Only the owner of the lock runs the engine.
const server = serve({ port: config.port, host: config.host, staticDir: config.staticDir, build: config.build, mode: config.armed ? 'live' : 'unarmed' })
const lock = new OwnerLock(config.dataDir, () => {
  console.error('[coordinator] another server owns the engine now: stopping this one')
  process.exit(1)
})

let running = false
let stopping = false

/** Hands over: finish the transaction in flight, save, give up the lock, then leave. */
async function stop(signal: string): Promise<void> {
  if (stopping) return
  stopping = true
  console.log(`[coordinator] ${signal}: handing over`)
  server.setState('stopping')
  if (running) await engine.stop()
  lock.release()
  await server.close()
  process.exit(0)
}
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => void stop(signal))

/** Reading the chain is safe for a standby to do, and makes the take-over quick. */
async function readChain(): Promise<void> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      await market.init()
      return
    } catch (error) {
      if (attempt >= 6) throw error
      console.error(`[engine] could not read the coin (try ${attempt} of 6):`, error instanceof Error ? error.message : error)
      await new Promise((resolve) => setTimeout(resolve, attempt * 2000))
    }
  }
}
const ready = Promise.all([readChain(), solPrice.start()])
ready.catch(() => {})

try {
  await lock.acquire(() => console.log('[coordinator] standby: waiting for the running server to hand over the engine'))
  if (!stopping) {
    server.setState('starting')
    await ready
    const wallet = config.wallet?.toBase58() ?? ''
    console.log(`[engine] ${market.oneWallet ? 'one wallet: the AI share of the fees is set aside in it' : 'the AI share of the fees goes to a second wallet'}`)
    if (config.feeMode === 'creator' && wallet && market.coinCreator && market.coinCreator !== wallet) {
      console.error(`[engine] WARNING: this wallet is not the coin's creator (${market.coinCreator}). It cannot claim the coin's creator fees.`)
    }
    console.log(`[engine] trading in the ${market.venue === 'pool' ? 'PumpSwap pool' : 'bonding curve'}, price ${market.price.toExponential(4)} SOL, market cap ${market.mcapSol.toFixed(1)} SOL`)
    // The saved state is read here, after the previous owner has written its last word.
    await engine.start()
    running = true
    server.attach(engine)
    server.setState('active')
    console.log('[coordinator] active')
  }
} catch (error) {
  console.error('[coordinator] could not start:', error instanceof Error ? error.message : error)
  lock.release()
  process.exit(1)
}
