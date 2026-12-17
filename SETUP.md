# Freewill: setup and going live

Freewill is two programs: the **engine** (`engine/`, trades and talks to Astra) and the **desk**
(`src/desk/`, the page). The name is set in one place: `src/desk/brand.ts`.

## Watch it first (nothing is sent)

1. Copy `.env.example` to `.env` and set `MINT` to the coin. Leave `ARMED=false`.
2. Optional: set `REHEARSAL_TANK_SOL=5` so Astra has a notional tank to decide with, and
   `REHEARSAL_FEES_SOL_PER_HOUR=1` so notional fees keep arriving after it spends that tank.
3. Start the engine, then the desk, in two terminals:

   ```
   npm run engine
   npm run dev
   ```

4. Open http://localhost:3000. Every trade is built and simulated against the live chain. None is sent.

Without `OPENROUTER_API_KEY` the engine runs a fixed fallback policy ("Safe mode") instead of Astra.

## Going live

Do these yourself. Keys never go into chat, the repo, or any file that is committed.

1. **The wallet.** One wallet does everything: the coin's dev (creator) wallet. Put its private key
   in `PRIVATE_KEY` in `.env`, as your wallet app exports it. Only the coin's creator
   can claim its creator fees, so this must be the wallet that launched the coin.
2. **What the engine does with it.** It claims the creator fees into that wallet. 80% of every
   claim is the tank. 20% is the AI reserve: it stays in the same wallet, set aside in the books,
   and Astra cannot spend it. When you take SOL out to pay for Astra, the engine takes it off the
   reserve first and never counts it as a trading loss. SOL you send in joins the tank.
3. **Everything else in that wallet is the tank too.** Whatever SOL and tokens it holds when the
   engine first goes live, including the dev's own buy, are Astra's to trade and burn. Keep there
   only what Astra may use.

   Optional: put the public address of a second wallet in `AI_WALLET` and the 20% goes there instead.
   It is set aside at every claim and sent each time it has reached `AI_SEND_AT_SOL` (0.1 SOL). A
   payment that could not be confirmed is not repeated for three minutes, so it is never paid twice.
   Topping up OpenRouter from that wallet is still up to you. `FEE_MODE=sharing` is for a
   coin whose creator fees are split on pump.fun between two wallets; with one wallet leave it out.
4. **RPC.** Put a paid RPC URL in `RPC_URL`. The public one is rate limited.
5. **Astra.** Put an OpenRouter key in `OPENROUTER_API_KEY`. `LIMIT_AI_DAILY_USD` caps the daily bill,
   and the engine spreads it across the day: 15% can be used at once, the rest unlocks evenly
   until midnight UTC, so Astra thinks less often instead of going dark in the afternoon.
6. Run unarmed once more with the real wallet and key, and read the thought log on the desk.
7. Set `ARMED=true` and restart the engine. The desk chip turns from "Unarmed" to "Live".

Start small. The budget is open: whatever is in the engine wallet above `LIMIT_RESERVE_SOL` can be
spent in a single buy. The only way to cap what Astra can spend is to keep less in that wallet.

To host it, follow [docs/DOKPLOY.md](docs/DOKPLOY.md): one Dokploy application, updated with no downtime.

## Nobody steers it

The desk is read-only. There is no pause button, no "think now" button and no control endpoint:
the engine's API only serves the snapshot and the live stream. The only way to stop Freewill is to
stop the engine process on the machine it runs on (Ctrl+C, or stop the service), and the only way
to change its limits is to edit `.env` there and restart it.

## Strategies

Astra invents its own strategies. Each one is a name, one sentence on what it means, and the
reflexes that carry it out. Every strategy it runs is saved in the playbook on the desk with how
long it ran, how many moves it made, its trading result and what it burned. Each time Astra
thinks it sees that record and can write a new strategy, change a saved one, or switch back to
any of them. It also sets the price move that wakes it early, so it can switch while a move is
happening. The playbook keeps the 12 most recently used.

A reflex is a trigger, a move and a size.

| Trigger | Fires when |
| --- | --- |
| `drop`, `rise` | the price moved a set percent within a set time |
| `quiet` | nobody traded for a set time (never a sell) |
| `below_cost`, `above_cost` | the price is a set percent under or over the tank's average cost |
| `big_sell`, `big_buy` | one trader trade of at least a set SOL size |
| `volume_spike` | traders did at least a set SOL volume within a set time |

Moves: buy, sell, buy and burn, burn. Sizes are a percent of what the move draws on: spendable
SOL for buys, held tokens for sells and burns. 100% is allowed.

## What Astra is told

Each time it wakes it gets one briefing. Besides the chart and the tank it now holds:

- **Its own record.** Its last moves with what the price did 1, 5 and 15 minutes later, a
  scorecard of its buys and sells, and the same for each reflex.
- **The market around it.** Buy and sell flow from other traders, the largest recent trades, how
  much SOL it takes to move the price 1% and 5%, what spending everything at once would do to
  the price, the SOL price with its 1-hour and 24-hour change, and who holds the coin (top 10
  and largest holder; this one needs a paid RPC, the public one refuses the call).
- **What is possible right now.** How much it can buy, sell and burn this second and what is
  blocked, so it stops planning moves that would be refused.
- **Its thinking budget.** What it spent today and how many thoughts the rest affords.

## Rules

Set in `.env`, read once when the engine starts. Astra cannot change them, and anything it asks
for beyond them is cut or refused and shown on the desk.

- **Open budget.** There is no limit on how much Astra buys or burns. Everything above
  `LIMIT_RESERVE_SOL` is its to spend in one move, and it may burn every token it holds.
- **No trading against itself.** An opposite trade needs the price to have moved
  `LIMIT_MIN_REVERSAL_PCT` first. This is not a setting to turn off (it has a floor of 0.5%);
  it is what keeps this market making and not wash trading.
- **Selling stays limited:** per sell (`LIMIT_MAX_SELL_PCT`, `LIMIT_MAX_SELL_IMPACT_PCT`), per
  hour (`LIMIT_HOURLY_SELL_X`), and never for less than the tokens cost, fee included, while `LIMIT_NO_SELL_BELOW_COST=true`.
  With that last rule on, tokens bought above the current price can only be held or burned.
- **Its words are checked.** Everything Astra writes is printed publicly, so code cuts links,
  handles and addresses out of it and withholds any sentence that promises a price or tells
  people to buy or hold (`engine/text.ts`).

## Safety stops

Nobody can pause Freewill, so it stops itself. Each stop trips and lifts on its own and shows
on the desk while it is tripped.

| Stop | Trips when | Holds back | Lifts |
| --- | --- | --- | --- |
| Crash | the price is `STOP_CRASH_PCT` (35%) under its 10-minute high | all buying | after `STOP_CRASH_PAUSE_SEC` |
| Daily loss | trading lost `STOP_DAILY_LOSS_PCT` (25%) of the tank in a UTC day | buying to hold (buy and burn still works) | at midnight UTC |
| Stale data | no fresh price for 30 seconds | every move | when a price arrives |
| Failing transactions | 3 transactions failed in a row | every move | after 5 minutes |

Burns never count as a trading loss. Set a stop's value to 0 to turn the crash or daily-loss
stop off. With an open budget the crash stop is what keeps the whole tank from being bought
into a collapse in one go.

When Astra does not answer (an API error or a timeout), nothing is wiped: its running strategy
and reflexes keep going and it is asked again after 30, 60 and 120 seconds. Only after four
misses in a row does Safe mode take over, and Astra takes back control the moment it answers.

## Checked, and not checked

Checked against the live chain, unarmed:
- reading a PumpSwap pool: price, market cap, other traders' trades, fee rate
- buy, sell and burn transactions build and simulate successfully (`npx tsx engine/check-live.ts`)
- open buy and burn sizing, the text check, missed-answer handling, AI budget pacing and the
  "tank spent" sleep, with a local stand-in for Astra against the live pool
- every safety stop, the reflex triggers and the sell rules, with a fake market
  (`npm run check:rules`, 34 checks, nothing touches the chain)
- inventing strategies, switching back to a saved one, and changing one, with the same stand-in
- SOL/USD from pump.fun, with Jupiter, Coinbase and Kraken as fallbacks

Not checked yet:
- reading the holder list (the public RPC refuses that call; it needs a paid RPC)
- a real call to Astra on OpenRouter (no key was available)
- a coin still on its bonding curve (only a graduated pool was tested)
- claiming and splitting creator fees (the test coin had none pending for this wallet)
- sending real transactions (`ARMED=true`)

Run the first live hour with a small tank and watch for these four.
