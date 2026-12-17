import { join } from 'node:path'
import type { PublicKey } from '@solana/web3.js'
import { Brain } from './brain.ts'
import { config, limits } from './config.ts'
import { Engine } from './engine.ts'
import { OwnerLock } from './lock.ts'
import { PumpMarket } from './pump.ts'
import { serve } from './server.ts'
import { SolPrice } from './usd.ts'

const mint = config.mint

/** Everything that trades. Without a coin none of it is made, so nothing can be sent. */
function makeEngine(coin: PublicKey) {
  const market = new PumpMarket({
    rpcUrl: config.rpcUrl,
    mint: coin,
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
    maxTokens: config.maxTokens,
  })

  const solPrice = new SolPrice()
  const engine = new Engine(market, brain, solPrice, limits, {
    armed: config.armed,
    coinName: config.coinName,
    ticker: config.ticker,
    mint: coin.toBase58(),
    model: config.model,
    walletAddress: config.wallet?.toBase58() ?? '',
    aiWalletAddress: config.aiWallet?.toBase58() ?? '',
    rehearsalTankSol: config.rehearsalTankSol,
    rehearsalFeesSolPerHour: config.rehearsalFeesSolPerHour,
    minClaimSol: config.minClaimSol,
    claimEverySec: config.claimEverySec,
    pollMs: config.pollMs,
    stateFile: join(config.dataDir, `${coin.toBase58()}.json`),
  })
  return { market, brain, solPrice, engine }
}
const desk = mint ? makeEngine(mint) : null

console.log(`[engine] ${mint ? `coin ${mint.toBase58()}` : 'no MINT set: the coin has not launched, nothing trades'}, build ${config.build}`)
if (desk) console.log(`[engine] ${config.armed ? 'ARMED: transactions will be sent' : 'unarmed: transactions are simulated, none is sent'}`)
if (desk) console.log(`[engine] brain: ${desk.brain.online ? config.model : 'no OpenRouter key, fallback policy only'}`)

// The server answers from the first moment, so a new version can say "standby" while the old
// one is still trading. Only the owner of the lock runs the engine.
const server = serve({ port: config.port, host: config.host, staticDir: config.staticDir, build: config.build, mode: config.armed ? 'live' : 'unarmed', limits, model: config.model })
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
  if (running) await desk?.engine.stop()
  lock.release()
  await server.close()
  process.exit(0)
}
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => void stop(signal))

/** Reading the chain is safe for a standby to do, and makes the take-over quick. */
async function readChain(market: PumpMarket): Promise<void> {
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
const ready = desk ? Promise.all([readChain(desk.market), desk.solPrice.start()]) : Promise.resolve()
ready.catch(() => {})

try {
  await lock.acquire(() => console.log('[coordinator] standby: waiting for the running server to hand over the engine'))
  if (!stopping && !desk) {
    // Still takes the lock first, so a server that was running a coin has saved and stopped.
    server.setState('waiting')
    console.log('[coordinator] waiting for a coin: set MINT and redeploy')
  } else if (!stopping && desk) {
    const { market, engine } = desk
    server.setState('starting')
    await ready
    const wallet = config.wallet?.toBase58() ?? ''
    console.log(`[engine] ${market.oneWallet ? 'one wallet: the AI share of the fees is set aside in it' : limits.aiSendAtSol > 0 ? `the AI share of the fees is sent to ${config.aiWallet?.toBase58()} each time it reaches ${limits.aiSendAtSol} SOL` : 'the AI share of the fees goes to a second wallet'}`)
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
