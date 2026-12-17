import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Keypair, PublicKey } from '@solana/web3.js'
import bs58 from 'bs58'
import type { HardLimits } from '../src/types/engine.ts'

/** A setting left blank (`RPC_URL=`) counts as not set, so a pasted template keeps the defaults. */
const env: Record<string, string | undefined> = Object.fromEntries(
  Object.entries(process.env).filter(([, value]) => value !== undefined && value.trim() !== ''),
)

function num(name: string, fallback: number): number {
  const raw = env[name]
  if (raw === undefined || raw === '') return fallback
  const value = Number(raw)
  if (!Number.isFinite(value)) throw new Error(`${name} must be a number, got "${raw}"`)
  return value
}

function pubkey(name: string): PublicKey | null {
  const raw = env[name]
  if (!raw) return null
  try {
    return new PublicKey(raw)
  } catch {
    throw new Error(`${name} is not a valid Solana address`)
  }
}

/**
 * The wallet's private key, from PRIVATE_KEY: the base58 string a wallet app exports, or a JSON
 * array of bytes. (ENGINE_KEYPAIR is an older name for the same setting, and ENGINE_KEYPAIR_PATH
 * reads it from a solana-keygen file instead.) It is never logged or sent anywhere.
 */
function loadKeypair(): Keypair | null {
  const inline = (env.PRIVATE_KEY ?? env.ENGINE_KEYPAIR)?.trim().replace(/^['"]|['"]$/g, '')
  if (inline) {
    try {
      const bytes = inline.startsWith('[') ? Uint8Array.from(JSON.parse(inline) as number[]) : bs58.decode(inline)
      return bytes.length === 32 ? Keypair.fromSeed(bytes) : Keypair.fromSecretKey(bytes)
    } catch {
      throw new Error('PRIVATE_KEY is not a valid private key (the base58 string your wallet exports, or a JSON array of bytes)')
    }
  }
  const path = env.ENGINE_KEYPAIR_PATH
  if (!path) return null
  if (!existsSync(path)) throw new Error(`ENGINE_KEYPAIR_PATH points to a file that does not exist`)
  const bytes = JSON.parse(readFileSync(path, 'utf8')) as number[]
  return Keypair.fromSecretKey(Uint8Array.from(bytes))
}

const keypair = loadKeypair()
const armed = env.ARMED === 'true'
/** Empty until the coin has launched: the server then runs without an engine and the desk says so. */
const mint = pubkey('MINT')
if (armed && mint && !keypair) throw new Error('ARMED=true needs PRIVATE_KEY')

/** Which build this is. An open page that sees a different one reloads itself. */
function buildId(): string {
  if (env.BUILD_ID) return env.BUILD_ID
  try {
    return readFileSync('build-id', 'utf8').trim() || 'dev'
  } catch {
    return 'dev'
  }
}

export const config = {
  mint,
  coinName: env.COIN_NAME ?? '',
  ticker: env.COIN_TICKER ?? '',
  rpcUrl: env.RPC_URL ?? 'https://api.mainnet-beta.solana.com',
  /** false: every transaction is built and simulated, none is sent. */
  armed,
  keypair,
  /** The wallet the engine trades from. Without a key it is only watched. */
  wallet: keypair?.publicKey ?? pubkey('ENGINE_WALLET'),
  /**
   * Where the AI share of the fees goes. Left out, it is the engine wallet itself: one wallet,
   * and the share is set aside inside it instead of being sent anywhere.
   */
  aiWallet: pubkey('AI_WALLET') ?? keypair?.publicKey ?? pubkey('ENGINE_WALLET'),
  /**
   * creator (default): the engine wallet is the coin's creator (the dev wallet) and claims the
   *          creator fees itself. With a separate AI_WALLET it sets the AI share aside and sends it
   *          there each time it has reached limits.aiSendAtSol.
   * sharing: the coin has a fee split set on pump.fun that names the engine and AI wallets
   *          (80/20, locked); the engine only triggers the payout.
   */
  feeMode: (env.FEE_MODE === 'sharing' ? 'sharing' : 'creator') as 'sharing' | 'creator',
  openrouterKey: env.OPENROUTER_API_KEY ?? '',
  model: env.ASTRA_MODEL ?? 'openai/gpt-6.3-astra',
  /** Any OpenRouter-compatible endpoint. */
  astraBaseUrl: (env.ASTRA_BASE_URL ?? 'https://openrouter.ai/api/v1').replace(/\/$/, ''),
  /** USD per million tokens, used only when the API does not report a cost. */
  priceInPerM: num('ASTRA_PRICE_IN', 8),
  priceOutPerM: num('ASTRA_PRICE_OUT', 40),
  /** Without a cap OpenRouter holds credit for the model's longest possible answer, about $5 a call. */
  maxTokens: Math.max(2000, Math.round(num('ASTRA_MAX_TOKENS', 10_000))),
  port: num('PORT', 8787),
  /** 127.0.0.1 on a desk machine; 0.0.0.0 in a container, where the proxy reaches it from outside. */
  host: env.HOST ?? '127.0.0.1',
  /** Where the engine's memory and its owner lock live. In production this is a volume that outlives versions. */
  dataDir: env.DATA_DIR ?? join(import.meta.dirname, 'data'),
  /** The built desk to serve next to the API. Empty: API only (the Vite dev server serves the desk). */
  staticDir: env.STATIC_DIR ?? '',
  build: buildId(),
  pollMs: num('POLL_MS', 1000),
  slippagePct: num('SLIPPAGE_PCT', 2),
  priorityMicroLamports: num('PRIORITY_MICROLAMPORTS', 50_000),
  /** Smallest pending fee worth a claim transaction. */
  minClaimSol: num('MIN_CLAIM_SOL', 0.02),
  claimEverySec: num('CLAIM_EVERY_SEC', 30),
  /** Unarmed only: a notional balance so the whole loop can be rehearsed against the live market. */
  rehearsalTankSol: num('REHEARSAL_TANK_SOL', 0),
  /** Unarmed only: notional fee income in SOL an hour, added to the rehearsal tank every five minutes. */
  rehearsalFeesSolPerHour: num('REHEARSAL_FEES_SOL_PER_HOUR', 0),
}

/** Only a separate AI wallet is paid by the engine. With a fee split on pump.fun, pump.fun pays it. */
const paysAiWallet = config.feeMode === 'creator' && config.aiWallet !== null && config.wallet !== null && !config.aiWallet.equals(config.wallet)

/**
 * Read once at start. Nothing the model outputs can change these.
 * There is no limit on how much Astra buys or burns: only the reserve stays behind.
 */
export const limits: HardLimits = {
  reserveSol: num('LIMIT_RESERVE_SOL', 0.05),
  maxSellPctOfTank: num('LIMIT_MAX_SELL_PCT', 20),
  maxSellImpactPct: num('LIMIT_MAX_SELL_IMPACT_PCT', 2),
  hourlySellX: num('LIMIT_HOURLY_SELL_X', 1),
  // Not a setting to turn off: this is what keeps it from trading against itself.
  minReversalPct: Math.max(0.5, num('LIMIT_MIN_REVERSAL_PCT', 1.5)),
  reversalWindowSec: Math.max(60, num('LIMIT_REVERSAL_WINDOW_SEC', 300)),
  noSellBelowCost: env.LIMIT_NO_SELL_BELOW_COST !== 'false',
  maxTradesPerMin: num('LIMIT_MAX_TRADES_PER_MIN', 6),
  maxStandingOrders: num('LIMIT_MAX_STANDING_ORDERS', 6),
  minWakeSec: num('LIMIT_MIN_WAKE_SEC', 15),
  maxWakeSec: num('LIMIT_MAX_WAKE_SEC', 900),
  aiDailyBudgetUsd: num('LIMIT_AI_DAILY_USD', 10),
  aiSharePct: 20,
  aiSendAtSol: paysAiWallet ? Math.max(0.01, num('AI_SEND_AT_SOL', 0.1)) : 0,
  crashPausePct: num('STOP_CRASH_PCT', 35),
  crashPauseSec: num('STOP_CRASH_PAUSE_SEC', 180),
  dailyLossPct: num('STOP_DAILY_LOSS_PCT', 25),
}
