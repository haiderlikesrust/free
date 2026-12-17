import BN from 'bn.js'
import {
  ComputeBudgetProgram,
  Connection,
  LAMPORTS_PER_SOL,
  PublicKey,
  SystemProgram,
  Transaction,
  type Keypair,
  type TransactionInstruction,
} from '@solana/web3.js'
import { createBurnCheckedInstruction, getAssociatedTokenAddressSync } from '@solana/spl-token'
import {
  OnlinePumpSdk,
  PUMP_SDK,
  bondingCurvePda,
  getBuyTokenAmountFromSolAmount,
  getSellSolAmountFromTokenAmount,
} from '@pump-fun/pump-sdk'
import { OnlinePumpAmmSdk, PUMP_AMM_SDK, canonicalPumpPoolPda, computeFeesBps } from '@pump-fun/pump-sdk/swap'
import type { Side } from '../src/types/engine.ts'

export interface ChainDelta {
  side: Side
  sol: number
  tokens: number
  price: number
}

export interface Fill {
  sol: number
  tokens: number
  price: number
  sig: string
}

export interface PumpOptions {
  rpcUrl: string
  mint: PublicKey
  wallet: PublicKey | null
  keypair: Keypair | null
  armed: boolean
  aiWallet: PublicKey | null
  feeMode: 'sharing' | 'creator'
  slippagePct: number
  priorityMicroLamports: number
  aiSharePct: number
}

type Venue = 'curve' | 'pool'

/**
 * The live pump.fun coin: its price, its trades, and the engine's own transactions.
 * Unarmed, transactions are built and simulated but never sent.
 */
export class PumpMarket {
  readonly conn: Connection
  private readonly pump: OnlinePumpSdk
  private readonly amm: OnlinePumpAmmSdk
  private readonly o: PumpOptions

  venue: Venue = 'curve'
  decimals = 6
  /** Reserves the price comes from, in SOL and whole tokens. */
  solReserve = 0
  tokenReserve = 0
  supply = 0
  /** Total trade fee and the creator's part of it, in percent. */
  feePct = 1.25
  creatorFeePct = 0.3
  ready = false

  private tokenProgram!: PublicKey
  private poolKey: PublicKey | null = null
  private baseVault: PublicKey | null = null
  private quoteVault: PublicKey | null = null
  private creator: PublicKey | null = null
  private lastSlowRefresh = 0
  /** Reserves as of the last report, and the engine's own fills since then. */
  private seenSol = 0
  private seenTokens = 0
  private inFlight = 0
  private ownFills: { side: Side; sol: number }[] = []

  constructor(options: PumpOptions) {
    this.o = options
    this.conn = new Connection(options.rpcUrl, 'confirmed')
    this.pump = new OnlinePumpSdk(this.conn)
    this.amm = new OnlinePumpAmmSdk(this.conn)
  }

  get price(): number {
    return this.tokenReserve > 0 ? this.solReserve / this.tokenReserve : 0
  }

  get mcapSol(): number {
    return this.price * this.supply
  }

  private get unit(): number {
    return 10 ** this.decimals
  }

  async init(): Promise<void> {
    const mintInfo = await this.conn.getAccountInfo(this.o.mint)
    if (!mintInfo) throw new Error('MINT does not exist on this network')
    this.tokenProgram = mintInfo.owner
    await this.refreshSupply()
    await this.detectVenue()
    await this.refreshReserves()
    await this.refreshFees()
    this.lastSlowRefresh = Date.now()
    this.ready = true
  }

  private async refreshSupply(): Promise<void> {
    const supply = await this.conn.getTokenSupply(this.o.mint)
    this.decimals = supply.value.decimals
    this.supply = Number(supply.value.amount) / 10 ** supply.value.decimals
  }

  private async detectVenue(): Promise<void> {
    let complete = true
    try {
      const curve = await this.pump.fetchBondingCurve(this.o.mint)
      complete = curve.complete
      this.creator = curve.creator
    } catch {
      // No curve account to read: treat the coin as trading in its pool.
    }
    if (!complete) {
      this.venue = 'curve'
      return
    }
    this.venue = 'pool'
    this.poolKey = canonicalPumpPoolPda(this.o.mint)
    const pool = await this.amm.fetchPool(this.poolKey)
    this.baseVault = pool.poolBaseTokenAccount
    this.quoteVault = pool.poolQuoteTokenAccount
    this.creator = pool.coinCreator
  }

  private async refreshReserves(): Promise<void> {
    if (this.venue === 'curve') {
      const curve = await this.pump.fetchBondingCurve(this.o.mint)
      if (curve.complete) {
        await this.detectVenue()
        if ((this.venue as Venue) === 'pool') return this.refreshReserves()
        return
      }
      this.solReserve = Number(curve.virtualQuoteReserves.toString()) / LAMPORTS_PER_SOL
      this.tokenReserve = Number(curve.virtualTokenReserves.toString()) / this.unit
      return
    }
    const [base, quote] = await this.conn.getMultipleAccountsInfo([this.baseVault!, this.quoteVault!])
    if (!base || !quote) throw new Error('pool vaults not found')
    // SPL token account layout: the amount is a u64 at byte 64.
    this.tokenReserve = Number(base.data.readBigUInt64LE(64)) / this.unit
    this.solReserve = Number(quote.data.readBigUInt64LE(64)) / LAMPORTS_PER_SOL
  }

  private async refreshFees(): Promise<void> {
    try {
      if (this.venue === 'pool') {
        const [globalConfig, feeConfig, pool] = await Promise.all([
          this.amm.fetchGlobalConfigAccount(),
          this.amm.fetchFeeConfigAccount(),
          this.amm.fetchPool(this.poolKey!),
        ])
        const fees = computeFeesBps({
          globalConfig,
          feeConfig,
          creator: pool.creator,
          baseMintSupply: new BN(Math.floor(this.supply * this.unit).toString()),
          baseMint: this.o.mint,
          baseReserve: new BN(Math.floor(this.tokenReserve * this.unit).toString()),
          quoteReserve: new BN(Math.floor(this.solReserve * LAMPORTS_PER_SOL).toString()),
          quoteMint: pool.quoteMint,
          isMayhemMode: pool.isMayhemMode,
          creatorFeeBps: pool.creatorFeeBps,
        })
        const creator = fees.creatorFeeBps.toNumber()
        this.creatorFeePct = creator / 100
        this.feePct = (fees.lpFeeBps.toNumber() + fees.protocolFeeBps.toNumber() + creator) / 100
      } else {
        // Published bonding-curve schedule: 1.25% total, 0.30% of it to the creator.
        this.feePct = 1.25
        this.creatorFeePct = 0.3
      }
    } catch {
      // Keep the last known rates; they only feed estimates, never a transaction.
    }
  }

  /** Reads the chain once and reports what other people traded since the last read. */
  async poll(): Promise<ChainDelta[]> {
    await this.refreshReserves()
    if (Date.now() - this.lastSlowRefresh > 30_000) {
      this.lastSlowRefresh = Date.now()
      await Promise.allSettled([this.refreshSupply(), this.refreshFees()])
    }
    // While one of the engine's own transactions is landing, wait: the reserves are about to
    // move by its fill, and that must not be reported as somebody else's trade.
    if (this.inFlight > 0) return []
    if (this.seenSol === 0) {
      this.seenSol = this.solReserve
      this.seenTokens = this.tokenReserve
      return []
    }

    const moved = this.solReserve - this.seenSol
    const movedTokens = this.tokenReserve - this.seenTokens
    this.seenSol = this.solReserve
    this.seenTokens = this.tokenReserve
    const own = this.ownFills.reduce((sum, f) => sum + (f.side === 'buy' ? f.sol : -f.sol), 0)
    this.ownFills = []
    const others = moved - own
    if (Math.abs(others) < 1e-4) return []
    const share = Math.abs(moved) > 1e-9 ? Math.min(1, Math.abs(others) / Math.abs(moved)) : 1
    return [{ side: others > 0 ? 'buy' : 'sell', sol: Math.abs(others), tokens: Math.abs(movedTokens) * share, price: this.price }]
  }

  // ---- estimates (constant product on the current reserves) -----------------

  quoteBuy(sol: number): { tokens: number; impactPct: number } {
    const net = sol * (1 - this.feePct / 100)
    const tokens = (this.tokenReserve * net) / (this.solReserve + net)
    const after = (this.solReserve + net) / (this.tokenReserve - tokens)
    return { tokens, impactPct: (after / this.price - 1) * 100 }
  }

  quoteSell(tokens: number): { sol: number; impactPct: number } {
    const gross = (this.solReserve * tokens) / (this.tokenReserve + tokens)
    const after = (this.solReserve - gross) / (this.tokenReserve + tokens)
    return { sol: gross * (1 - this.feePct / 100), impactPct: (1 - after / this.price) * 100 }
  }

  /** Largest buy, in SOL, that moves the price by at most pct percent. */
  maxBuyForImpact(pct: number): number {
    const net = this.solReserve * (Math.sqrt(1 + pct / 100) - 1)
    return net / (1 - this.feePct / 100)
  }

  /** Largest sell, in tokens, that moves the price by at most pct percent. */
  maxSellForImpact(pct: number): number {
    return this.tokenReserve * (1 / Math.sqrt(1 - pct / 100) - 1)
  }

  // ---- balances -------------------------------------------------------------

  async balances(): Promise<{ sol: number; tokens: number }> {
    if (!this.o.wallet) return { sol: 0, tokens: 0 }
    const ata = getAssociatedTokenAddressSync(this.o.mint, this.o.wallet, true, this.tokenProgram)
    const [lamports, token] = await Promise.all([
      this.conn.getBalance(this.o.wallet),
      this.conn.getTokenAccountBalance(ata).catch(() => null),
    ])
    return { sol: lamports / LAMPORTS_PER_SOL, tokens: token ? Number(token.value.amount) / this.unit : 0 }
  }

  /**
   * Who holds the coin, from its 20 largest token accounts, with the pool (or curve) and the
   * engine's own account told apart. Shares are percent of supply. Null when the RPC does not
   * serve this call: the public one refuses it.
   */
  async holders(): Promise<{ top10Pct: number; largestPct: number; poolPct: number; ownPct: number } | null> {
    try {
      if (!this.supply) return null
      const { value } = await this.conn.getTokenLargestAccounts(this.o.mint)
      const pool = this.venue === 'pool'
        ? this.baseVault
        : getAssociatedTokenAddressSync(this.o.mint, bondingCurvePda(this.o.mint), true, this.tokenProgram)
      const own = this.o.wallet ? getAssociatedTokenAddressSync(this.o.mint, this.o.wallet, true, this.tokenProgram) : null
      let poolPct = 0
      let ownPct = 0
      const others: number[] = []
      for (const account of value) {
        const pct = (Number(account.amount) / this.unit / this.supply) * 100
        if (pool && account.address.equals(pool)) poolPct = pct
        else if (own && account.address.equals(own)) ownPct = pct
        else others.push(pct)
      }
      others.sort((a, b) => b - a)
      return { top10Pct: others.slice(0, 10).reduce((sum, pct) => sum + pct, 0), largestPct: others[0] ?? 0, poolPct, ownPct }
    } catch {
      return null
    }
  }

  /** Creator fees waiting to be claimed, in SOL. */
  async pendingFees(): Promise<number> {
    try {
      if (this.o.feeMode === 'sharing') {
        const result = await this.pump.getMinimumDistributableFee(this.o.mint, this.o.wallet ?? undefined)
        return Number(result.distributableFees.toString()) / LAMPORTS_PER_SOL
      }
      const creator = this.o.wallet ?? this.creator
      if (!creator) return 0
      const balance = await this.pump.getCreatorVaultBalanceBothPrograms(creator)
      return Number(balance.toString()) / LAMPORTS_PER_SOL
    } catch {
      return 0
    }
  }

  // ---- transactions ---------------------------------------------------------

  private lamports(sol: number): BN {
    return new BN(Math.floor(sol * LAMPORTS_PER_SOL).toString())
  }

  private raw(tokens: number): BN {
    return new BN(Math.floor(tokens * this.unit).toString())
  }

  private async buildBuy(sol: number): Promise<TransactionInstruction[]> {
    const user = this.o.wallet!
    if (this.venue === 'pool') {
      const state = await this.amm.swapSolanaState(this.poolKey!, user)
      return PUMP_AMM_SDK.buyQuoteInput(state, this.lamports(sol), this.o.slippagePct)
    }
    const [global, feeConfig, state] = await Promise.all([
      this.pump.fetchGlobal(),
      this.pump.fetchFeeConfig(),
      this.pump.fetchBuyState(this.o.mint, user, this.tokenProgram),
    ])
    const solAmount = this.lamports(sol)
    const amount = getBuyTokenAmountFromSolAmount({
      global,
      feeConfig,
      mintSupply: state.bondingCurve.tokenTotalSupply,
      bondingCurve: state.bondingCurve,
      amount: solAmount,
      quoteMint: state.quoteMint,
    })
    return PUMP_SDK.buyInstructions({
      global,
      bondingCurveAccountInfo: state.bondingCurveAccountInfo,
      bondingCurve: state.bondingCurve,
      associatedUserAccountInfo: state.associatedUserAccountInfo,
      mint: this.o.mint,
      user,
      amount,
      solAmount,
      slippage: this.o.slippagePct,
      tokenProgram: this.tokenProgram,
    })
  }

  private async buildSell(tokens: number): Promise<TransactionInstruction[]> {
    const user = this.o.wallet!
    if (this.venue === 'pool') {
      const state = await this.amm.swapSolanaState(this.poolKey!, user)
      return PUMP_AMM_SDK.sellBaseInput(state, this.raw(tokens), this.o.slippagePct)
    }
    const [global, feeConfig, state] = await Promise.all([
      this.pump.fetchGlobal(),
      this.pump.fetchFeeConfig(),
      this.pump.fetchSellState(this.o.mint, user, this.tokenProgram),
    ])
    const amount = this.raw(tokens)
    return PUMP_SDK.sellInstructions({
      global,
      bondingCurveAccountInfo: state.bondingCurveAccountInfo,
      bondingCurve: state.bondingCurve,
      mint: this.o.mint,
      user,
      amount,
      solAmount: getSellSolAmountFromTokenAmount({
        global,
        feeConfig,
        mintSupply: state.bondingCurve.tokenTotalSupply,
        bondingCurve: state.bondingCurve,
        amount,
        quoteTransferFee: state.quoteTransferFee,
      }),
      slippage: this.o.slippagePct,
      tokenProgram: this.tokenProgram,
      mayhemMode: state.bondingCurve.isMayhemMode,
    })
  }

  /**
   * Armed: signs, sends and confirms. Unarmed: simulates against the live chain when a wallet is
   * known, and sends nothing. Returns what the wallet's SOL and token balances changed by;
   * read is false when the transaction landed but the RPC could not say by how much.
   */
  private async submit(instructions: TransactionInstruction[]): Promise<{ sig: string; dSol: number; dTokens: number; read: boolean } | null> {
    const user = this.o.wallet
    if (!user) return null
    const tx = new Transaction().add(
      ComputeBudgetProgram.setComputeUnitLimit({ units: 400_000 }),
      ComputeBudgetProgram.setComputeUnitPrice({ microLamports: this.o.priorityMicroLamports }),
      ...instructions,
    )
    const latest = await this.conn.getLatestBlockhash('confirmed')
    tx.recentBlockhash = latest.blockhash
    tx.feePayer = user

    if (!this.o.armed || !this.o.keypair) {
      const simulated = await this.conn.simulateTransaction(tx)
      if (simulated.value.err) {
        const tail = (simulated.value.logs ?? []).slice(-3).join(' | ')
        throw new Error(`simulation failed: ${JSON.stringify(simulated.value.err)} ${tail}`)
      }
      return null
    }

    tx.sign(this.o.keypair)
    const sig = await this.conn.sendRawTransaction(tx.serialize(), { maxRetries: 3 })
    const confirmed = await this.conn.confirmTransaction({ signature: sig, ...latest }, 'confirmed')
    if (confirmed.value.err) throw new Error(`transaction ${sig} failed: ${JSON.stringify(confirmed.value.err)}`)

    const detail = await this.conn.getTransaction(sig, { commitment: 'confirmed', maxSupportedTransactionVersion: 0 })
    const meta = detail?.meta
    if (!meta) return { sig, dSol: 0, dTokens: 0, read: false }
    const mine = (list: typeof meta.postTokenBalances) =>
      Number(list?.find((b) => b.owner === user.toBase58() && b.mint === this.o.mint.toBase58())?.uiTokenAmount.amount ?? 0)
    return {
      sig,
      read: true,
      dSol: (meta.postBalances[0] - meta.preBalances[0]) / LAMPORTS_PER_SOL,
      dTokens: (mine(meta.postTokenBalances) - mine(meta.preTokenBalances)) / this.unit,
    }
  }

  private async tracked<T>(run: () => Promise<T>): Promise<T> {
    this.inFlight += 1
    try {
      return await run()
    } finally {
      this.inFlight -= 1
    }
  }

  async buy(sol: number): Promise<Fill> {
    const estimate = this.quoteBuy(sol)
    const result = this.o.wallet ? await this.tracked(async () => this.submit(await this.buildBuy(sol))) : null
    const fill = result && result.dTokens > 0
      ? { sol: -result.dSol, tokens: result.dTokens, sig: result.sig }
      : { sol, tokens: estimate.tokens, sig: result?.sig ?? '' }
    if (result) this.ownFills.push({ side: 'buy', sol: fill.sol })
    return { ...fill, price: fill.sol / fill.tokens }
  }

  async sell(tokens: number): Promise<Fill> {
    const estimate = this.quoteSell(tokens)
    const result = this.o.wallet ? await this.tracked(async () => this.submit(await this.buildSell(tokens))) : null
    const fill = result && result.dTokens < 0
      ? { sol: result.dSol, tokens: -result.dTokens, sig: result.sig }
      : { sol: estimate.sol, tokens, sig: result?.sig ?? '' }
    if (result) this.ownFills.push({ side: 'sell', sol: fill.sol })
    return { ...fill, price: fill.sol / fill.tokens }
  }

  async burn(tokens: number): Promise<string> {
    if (!this.o.wallet) return ''
    const ata = getAssociatedTokenAddressSync(this.o.mint, this.o.wallet, true, this.tokenProgram)
    const result = await this.submit([
      createBurnCheckedInstruction(ata, this.o.mint, this.o.wallet, BigInt(this.raw(tokens).toString()), this.decimals, [], this.tokenProgram),
    ])
    return result?.sig ?? ''
  }

  /** True when the AI share stays in the engine wallet: there is no second wallet to pay. */
  get oneWallet(): boolean {
    return !this.o.aiWallet || (this.o.wallet !== null && this.o.aiWallet.equals(this.o.wallet))
  }

  /** The coin's creator, as read from the chain. Creator fees can only be claimed by this wallet. */
  get coinCreator(): string {
    return this.creator?.toBase58() ?? ''
  }

  /**
   * Claims the coin's creator fees. Returns the tank's part and the AI's part.
   * In creator mode everything arrives in the engine wallet and the AI part is set aside in the
   * books (sendAiShare pays it out). In sharing mode pump.fun pays both wallets by the coin's split.
   */
  async claimFees(pendingSol: number): Promise<{ engineSol: number; aiSol: number; sig: string } | null> {
    const user = this.o.wallet
    if (!user || !this.o.armed) return null
    const aiShare = this.o.aiSharePct / 100
    const instructions = this.o.feeMode === 'sharing'
      ? (await this.pump.buildDistributeCreatorFeesInstructions(this.o.mint, { payer: user })).instructions
      : await this.pump.collectCoinCreatorFeeInstructions(user)
    const result = await this.submit(instructions)
    if (!result) return null
    if (this.oneWallet || this.o.feeMode === 'creator') {
      // A claim that landed but could not be read back is booked at what was waiting.
      const arrived = result.read ? Math.max(0, result.dSol) : pendingSol
      return { engineSol: arrived * (1 - aiShare), aiSol: arrived * aiShare, sig: result.sig }
    }
    const engineSol = result.read ? Math.max(0, result.dSol) : pendingSol * (1 - aiShare)
    return { engineSol, aiSol: (engineSol * aiShare) / (1 - aiShare), sig: result.sig }
  }

  /** Sends the AI's share to its own wallet. Throws when the transaction failed or could not be confirmed. */
  async sendAiShare(sol: number): Promise<string | null> {
    const user = this.o.wallet
    const to = this.o.aiWallet
    if (!user || !to || !this.o.armed || this.oneWallet || this.o.feeMode !== 'creator') return null
    const result = await this.submit([
      SystemProgram.transfer({ fromPubkey: user, toPubkey: to, lamports: Math.floor(sol * LAMPORTS_PER_SOL) }),
    ])
    return result?.sig ?? null
  }
}
