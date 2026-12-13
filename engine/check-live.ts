// Builds every kind of engine transaction for a coin and simulates it against the live chain with a
// throwaway wallet. Nothing is sent. A healthy result is a simulation that reaches the program and
// fails only because the throwaway wallet has no funds or tokens.
import { Keypair, PublicKey } from '@solana/web3.js'
import { PumpMarket } from './pump.ts'

const mint = process.env.MINT
if (!mint) throw new Error('MINT is required')
const wallet = process.env.ENGINE_WALLET ? new PublicKey(process.env.ENGINE_WALLET) : Keypair.generate().publicKey

const market = new PumpMarket({
  rpcUrl: process.env.RPC_URL ?? 'https://api.mainnet-beta.solana.com',
  mint: new PublicKey(mint),
  wallet,
  keypair: null,
  armed: false,
  aiWallet: null,
  feeMode: process.env.FEE_MODE === 'creator' ? 'creator' : 'sharing',
  slippagePct: 2,
  priorityMicroLamports: 50_000,
  aiSharePct: 20,
})

await market.init()
console.log(`venue ${market.venue} · price ${market.price.toExponential(4)} SOL · fee ${market.feePct}% (creator ${market.creatorFeePct}%)`)
console.log('quote buy 0.1 SOL  ->', market.quoteBuy(0.1))
console.log('quote sell 10k     ->', market.quoteSell(10_000))
console.log('balances           ->', await market.balances())
console.log('pending fees       ->', await market.pendingFees())

for (const [name, run] of [
  ['buy 0.01 SOL', () => market.buy(0.01)],
  ['sell 1000 tokens', () => market.sell(1000)],
  ['burn 1000 tokens', () => market.burn(1000)],
] as const) {
  try {
    console.log(`${name}: simulated OK`, await run())
  } catch (error) {
    console.log(`${name}: ${error instanceof Error ? error.message.slice(0, 420) : error}`)
  }
}
