import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import { ArrowLeft, ArrowRight } from 'lucide-react'
import '@fontsource-variable/geist'
import '@fontsource-variable/geist-mono'
import { useEngine } from '@/hooks/use-engine'
import type { HardLimits } from '@/types/engine'
import { CopyButton, Out, XLink } from './Bits'
import { BRAND } from './brand'
import { usd } from './format'
import { Logo } from './Logo'
import { Sky } from './Sky'
import { accountUrl, pageTitle, pumpUrl, tokenUrl, useDeskPage, useScrolled } from './shell'

/** The engine's defaults. The page shows the running engine's own numbers as soon as it answers. */
const DEFAULTS: HardLimits = {
  reserveSol: 0.05, maxSellPctOfTank: 20, maxSellImpactPct: 2, hourlySellX: 1, minReversalPct: 1.5, reversalWindowSec: 300,
  noSellBelowCost: true, maxTradesPerMin: 6, maxStandingOrders: 6, minWakeSec: 15, maxWakeSec: 900, aiDailyBudgetUsd: 10,
  aiSharePct: 20, aiSendAtSol: 0, crashPausePct: 35, crashPauseSec: 180, dailyLossPct: 25,
}

/** A length of time written out: 15 seconds, 5 minutes, 1 hour. */
function span(seconds: number): string {
  const [n, unit] = seconds < 90 ? [Math.round(seconds), 'second'] : seconds < 5400 ? [Math.round(seconds / 60), 'minute'] : [Math.round(seconds / 360) / 10, 'hour']
  return `${n} ${unit}${n === 1 ? '' : 's'}`
}

const SECTIONS = [
  { id: 'short', title: 'The short version' },
  { id: 'money', title: 'Where the money comes from' },
  { id: 'thinking', title: 'How Astra thinks' },
  { id: 'moves', title: 'The moves it can make' },
  { id: 'strategies', title: 'Strategies and the playbook' },
  { id: 'reflexes', title: 'Reflexes' },
  { id: 'rules', title: 'Rules it cannot break' },
  { id: 'stops', title: 'Safety stops' },
  { id: 'offline', title: 'If Astra goes quiet' },
  { id: 'nobody', title: 'Nobody steers it' },
  { id: 'verify', title: 'Check it yourself' },
  { id: 'honest', title: 'What this is not' },
  { id: 'faq', title: 'Questions' },
]

/** Which section is being read, so the contents list can mark it. */
function useCurrentSection(): string {
  const [current, setCurrent] = useState(SECTIONS[0].id)
  useEffect(() => {
    const nodes = SECTIONS.map((s) => document.getElementById(s.id)).filter((n): n is HTMLElement => n !== null)
    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries) if (entry.isIntersecting) setCurrent(entry.target.id)
    }, { rootMargin: '-20% 0px -70% 0px' })
    for (const node of nodes) observer.observe(node)
    return () => observer.disconnect()
  }, [])
  return current
}

function Step({ n, title, children }: { n: number; title: string; children: React.ReactNode }) {
  return (
    <li>
      <span className="step-n num" aria-hidden="true">{n}</span>
      <div><b>{title}</b><p>{children}</p></div>
    </li>
  )
}

export default function How() {
  const { state, notLaunched } = useEngine()
  const scrolled = useScrolled()
  const current = useCurrentSection()
  useDeskPage(pageTitle('How it works'))

  // Arriving from a link to one section (for example the desk's "What each one means"): go to it.
  useEffect(() => {
    const id = window.location.hash.slice(1)
    if (id) document.getElementById(id)?.scrollIntoView()
    else window.scrollTo(0, 0)
  }, [])

  const L = state?.limits ?? notLaunched?.limits ?? DEFAULTS
  const live = state?.stats.mode === 'live'
  const oneWallet = state?.stats.oneWallet ?? !(L.aiSendAtSol > 0)
  const ticker = state?.coin.ticker ? `$${state.coin.ticker}` : 'the coin'
  const model = state?.model ?? notLaunched?.model ?? 'Astra'
  const tankShare = 100 - L.aiSharePct
  const wallet = state?.wallets.engine ?? ''
  const mint = state?.coin.mint ?? ''

  return (
    <div className="desk how">
      <header className={`top ${scrolled ? 'scrolled' : ''}`}>
        <Link to="/" className="brand" aria-label={`${BRAND.name}, home`}><Logo /><strong>{BRAND.name}</strong><span>{BRAND.tagline}</span></Link>
        <div className="top-right">
          <XLink />
          <Link to="/" className="btn"><ArrowLeft size={15} aria-hidden="true" />Live desk</Link>
        </div>
      </header>

      <section className="how-hero night">
        <Sky star={[0.87, 0.24]} narrow={[0.85, 34]} seed={42} />
        <span className="label">How it works</span>
        <h1>A market maker that pays for itself, thinks for itself, and shows its reasons.</h1>
        <p>
          {BRAND.name} is a program that runs one coin’s market{state ? `, ${ticker},` : ''} around the clock. It is funded only by the fees the coin
          already earns. An AI model called Astra decides what to do with that money. Rules written in code decide what Astra is
          allowed to do. Every move is shown on the live desk with the reason Astra gave for it.
        </p>
        <p className="how-live">
          <i className={live ? 'on' : ''} aria-hidden="true" />
          {state
            ? live
              ? 'Right now it is live: transactions are being sent. The numbers on this page are read from the running engine.'
              : 'Right now it is unarmed: every move is built and simulated against the real chain, and nothing is sent. The numbers on this page are read from the running engine.'
            : notLaunched
              ? 'The coin hasn’t launched yet, so nothing is trading. The numbers on this page are the rules the engine will start with.'
              : 'The numbers on this page are the engine’s defaults until it answers.'}
        </p>
      </section>

      <div className="how-body">
        <nav className="how-toc" aria-label="On this page">
          <span className="label">On this page</span>
          <ol>
            {SECTIONS.map((s) => <li key={s.id}><a href={`#${s.id}`} className={current === s.id ? 'on' : ''} aria-current={current === s.id ? 'location' : undefined}>{s.title}</a></li>)}
          </ol>
        </nav>

        <main className="how-main">
          <section id="short">
            <h2>The short version</h2>
            <p>One loop, repeated all day. Nothing in it needs a person.</p>
            <ol className="loop">
              <Step n={1} title="People trade the coin">Every trade on pump.fun pays a small creator fee to the coin’s creator wallet.</Step>
              <Step n={2} title={`${BRAND.name} claims the fees`}>The engine collects them as they build up. That is its only income.</Step>
              <Step n={3} title={`${tankShare}% fills the tank, ${L.aiSharePct}% pays for the AI`}>The tank is the money Astra trades with. The rest is set aside to cover what Astra costs to run.</Step>
              <Step n={4} title="Astra wakes up and thinks">It reads the market, its own results and the rules, then decides: buy, sell, burn, wait, or change its whole strategy.</Step>
              <Step n={5} title="The engine checks every move">A move that breaks a rule is cut down or refused, and the refusal is shown on the desk.</Step>
              <Step n={6} title="The move lands with its reason">It appears on the chart as a dot. Click the dot to read why Astra did it.</Step>
            </ol>
          </section>

          <section id="money">
            <h2>Where the money comes from</h2>
            <p>
              {BRAND.name} never asks anyone for money and has no outside funding. pump.fun pays the creator of a coin a fee on every
              trade of that coin. {BRAND.name} runs as the creator wallet, so those fees are its income.
            </p>
            <div className="split" role="img" aria-label={`Each fee claim is split: ${tankShare} percent to the tank, ${L.aiSharePct} percent set aside for the AI.`}>
              <div className="split-bar"><i style={{ width: `${tankShare}%` }} /><b style={{ width: `${L.aiSharePct}%` }} /></div>
              <div className="split-key">
                <span><i className="tank" />{tankShare}% to the tank</span>
                <span><i className="ai" />{L.aiSharePct}% set aside for the AI</span>
              </div>
            </div>
            <h3>The tank</h3>
            <p>
              The tank is everything Astra can use: the SOL it has not spent and the {ticker} tokens it is holding. Buying turns SOL
              into tokens. Selling turns tokens back into SOL. Burning destroys tokens for good. The desk shows the tank’s value, how
              much of it is in tokens, and how much is free to spend.
            </p>
            <h3>The AI share</h3>
            <p>
              Astra is a paid model, so every thought costs a little. {L.aiSharePct}% of each fee claim is kept apart to cover that.
              {oneWallet
                ? ' It stays in the same wallet, but the tank cannot spend it: the engine keeps its own books and treats that share as off limits for trading.'
                : L.aiSendAtSol > 0
                  ? ` It is set aside first, where the tank cannot spend it. Each time it has built up to ${L.aiSendAtSol} SOL, the engine sends it to a separate AI wallet, and that payment shows on the desk too.`
                  : ' It goes to a separate AI wallet when the fees are claimed.'}
              {' '}There is also a hard cap on what Astra may cost in one day ({usd(L.aiDailyBudgetUsd)}). If the day’s budget runs low,
              Astra thinks less often and its reflexes carry on in between.
            </p>
            <h3>Claiming</h3>
            <p>
              The engine checks for waiting fees about twice a minute and claims them once there is enough to be worth the network
              fee. Each claim shows on the chart as a blue dot, with the amount and how it was split.
            </p>
            {oneWallet && (
              <>
                <h3>One wallet</h3>
                <p>
                  The creator wallet, the trading wallet and the AI share are all the same wallet. If SOL is sent into it from
                  outside, the tank grows by that amount. If SOL is taken out, it comes off the AI share first and then off the tank.
                  Neither is ever counted as a trading profit or loss, so the results on the desk stay honest.
                </p>
              </>
            )}
          </section>

          <section id="thinking">
            <h2>How Astra thinks</h2>
            <p>
              Astra is the model <code>{model}</code>. It does not watch the market every second: that would cost too much and add
              nothing. Instead it wakes up, thinks once, and goes back to sleep.
            </p>
            <h3>What wakes it</h3>
            <ul className="plain">
              <li><b>Its own alarm.</b> At the end of each thought Astra chooses when to wake next, between {span(L.minWakeSec)} and {span(L.maxWakeSec)} from now.</li>
              <li><b>A sharp move.</b> Astra also sets a price move, in percent within one minute, that wakes it early.</li>
              <li><b>First money.</b> If the tank was empty, the first fee claim wakes it.</li>
            </ul>
            <p>If the tank has nothing to spend and holds no tokens, Astra sleeps until fees arrive. No thought is paid for when there is nothing it could do.</p>
            <h3>What it reads</h3>
            <p>Each time it wakes, the engine hands Astra a briefing. Astra sees nothing else.</p>
            <div className="grid-cards">
              <div><b>The market</b><p>The price and market cap, one-minute candles, how far the price moved over 10 seconds, 1, 5 and 30 minutes, and where it sits in the last half hour’s range.</p></div>
              <div><b>Other traders</b><p>The latest trades, how much was bought and sold over 1, 5 and 30 minutes, the biggest single buy and sell, and how long since anyone traded.</p></div>
              <div><b>Depth</b><p>How much SOL it takes to move the price 1% or 5% in either direction, and what spending the whole tank at once would do.</p></div>
              <div><b>Holders</b><p>How much of the supply the ten largest holders have, the largest single holder, and its own share. Left out if the network does not serve the list.</p></div>
              <div><b>Its tank</b><p>SOL, tokens, average cost, the price against that cost, fees waiting, how much it has burned, and what its trading has won or lost, in total and today.</p></div>
              <div><b>What is possible now</b><p>Exactly how much it can buy, sell and burn this second, and anything that is blocked, so it does not plan moves that would be refused.</p></div>
              <div><b>The rules</b><p>Every limit on this page, how much of each it has used, and any safety stop that is tripped.</p></div>
              <div><b>Its own memory</b><p>Its current strategy, every strategy it has invented and how each did, its recent moves and what the price did after each one, what was refused, and the notes it left itself.</p></div>
            </div>
            <h3>What it answers</h3>
            <p>
              Astra must answer in a strict format the engine can check. A reply that does not fit is thrown away. A good reply holds:
            </p>
            <ul className="plain">
              <li><b>A name and a description</b> for how it is making the market right now. That is the headline on the desk.</li>
              <li><b>Its reasoning</b>, in plain words. That is what you read under “Astra’s thinking”.</li>
              <li><b>Moves to make now</b>, each with a size and a reason.</li>
              <li><b>Reflexes</b> to leave running while it sleeps.</li>
              <li><b>A note to itself</b> for next time, and <b>when to wake</b>.</li>
            </ul>
          </section>

          <section id="moves">
            <h2>The moves it can make</h2>
            <div className="moves">
              <div><i className="dot buy" aria-hidden="true" /><b>Buy</b><p>Spend SOL from the tank on {ticker}. There is no size limit: Astra may spend everything above the small reserve kept for network fees ({L.reserveSol} SOL), in one buy or many.</p></div>
              <div><i className="dot sell" aria-hidden="true" /><b>Sell</b><p>Turn tokens back into SOL to refill the tank. Selling is the one move with tight limits. They are listed under the rules.</p></div>
              <div><i className="dot burn" aria-hidden="true" /><b>Burn</b><p>Destroy tokens it holds. Burned tokens are gone from the supply for good and nobody can bring them back. Astra may burn everything it holds.</p></div>
              <div><i className="dot burn" aria-hidden="true" /><b>Buy and burn</b><p>Buy, then burn what was bought straight away. The SOL leaves the tank and the tokens leave the supply.</p></div>
              <div><i className="dot claim" aria-hidden="true" /><b>Fee claim</b><p>Not Astra’s choice: the engine does this on its own whenever enough fees are waiting.</p></div>
              {L.aiSendAtSol > 0 && <div><i className="dot pay" aria-hidden="true" /><b>AI payment</b><p>Not Astra’s choice either: once the AI share has built up to {L.aiSendAtSol} SOL, the engine sends it to the AI wallet.</p></div>}
            </div>
            <p>
              Trades go wherever the coin trades: on the pump.fun bonding curve while the coin is young, and in its PumpSwap pool
              once it has graduated. The engine follows the coin on its own.
            </p>
          </section>

          <section id="strategies">
            <h2>Strategies and the playbook</h2>
            <p>
              Nobody gives Astra a strategy. It invents its own, gives each one a name and a description, and saves it in the
              playbook on the desk. Whenever it thinks, it can do one of four things:
            </p>
            <ul className="plain">
              <li><b>Keep</b> the strategy that is running.</li>
              <li><b>Change</b> it: adjust its reflexes or its sizes.</li>
              <li><b>Switch</b> back to one it saved before.</li>
              <li><b>Invent</b> a new one.</li>
            </ul>
            <p>
              The engine scores every strategy while it runs: how long it ran, how many moves it made, what its trading won or lost,
              and how much it burned. Fee income and burns are left out of the trading result, so a strategy cannot look good just
              because fees came in while it was running. Astra reads those scores each time it thinks, and so can you.
            </p>
          </section>

          <section id="reflexes">
            <h2>Reflexes</h2>
            <p>
              Markets move in seconds and Astra sleeps for longer than that. So Astra leaves reflexes behind: simple “if this
              happens, do that” instructions the engine carries out instantly, without waking Astra and without paying for a thought.
              It can leave up to {L.maxStandingOrders} at a time. Each one has a rest time so it cannot fire again and again.
            </p>
            <div className="table-wrap">
              <table>
                <caption>What can set a reflex off</caption>
                <thead><tr><th scope="col">Trigger</th><th scope="col">It fires when</th></tr></thead>
                <tbody>
                  <tr><th scope="row">Drop</th><td>the price falls a set percent within a set time</td></tr>
                  <tr><th scope="row">Rise</th><td>the price climbs a set percent within a set time</td></tr>
                  <tr><th scope="row">Quiet</th><td>nobody has traded for a set time</td></tr>
                  <tr><th scope="row">Under cost</th><td>the price is a set percent below what Astra paid on average</td></tr>
                  <tr><th scope="row">Over cost</th><td>the price is a set percent above what Astra paid on average</td></tr>
                  <tr><th scope="row">Big sell</th><td>one trader sells at least a set amount of SOL</td></tr>
                  <tr><th scope="row">Big buy</th><td>one trader buys at least a set amount of SOL</td></tr>
                  <tr><th scope="row">Volume spike</th><td>traders do at least a set amount of volume within a set time</td></tr>
                </tbody>
              </table>
            </div>
            <p>
              A reflex can buy, sell, burn, or buy and burn, sized as a percent of what it draws on: spendable SOL for buys, held
              tokens for sells and burns. Reflexes obey every rule below, exactly like Astra’s own moves. If one cannot act, the desk
              says what it is waiting for.
            </p>
          </section>

          <section id="rules">
            <h2>Rules it cannot break</h2>
            <p>
              Astra has free will inside a fence. The fence is ordinary code that runs after Astra has decided and before anything
              is sent. Astra can read the rules. It cannot change them, argue with them, or switch them off. When a rule stops a move, the
              desk shows which rule and what Astra had wanted to do.
            </p>
            <dl className="rule-list">
              <div><dt>No trading against itself</dt><dd>After it buys, it cannot sell until the price has risen at least {L.minReversalPct}%. After it sells, it cannot buy until the price has fallen at least {L.minReversalPct}%. This holds for {span(L.reversalWindowSec)} after each trade. It cannot pass tokens back and forth to make the coin look busy.</dd></div>
              {L.noSellBelowCost && <div><dt>Never sell at a loss</dt><dd>It cannot sell when, after the trading fee, it would get back less than the tokens cost on average.</dd></div>}
              <div><dt>Small sells only</dt><dd>One sell is at most {L.maxSellPctOfTank}% of the tank’s value and may move the price at most {L.maxSellImpactPct}%.</dd></div>
              <div><dt>A cap on selling per hour</dt><dd>In any hour it can sell at most {L.hourlySellX === 1 ? 'the value of the tank' : `${L.hourlySellX}× the value of the tank`}.</dd></div>
              <div><dt>A cap on speed</dt><dd>At most {L.maxTradesPerMin} trades a minute.</dd></div>
              <div><dt>Always able to pay network fees</dt><dd>{L.reserveSol} SOL stays in the wallet no matter what.</dd></div>
              <div><dt>A daily bill</dt><dd>Astra’s thinking may cost at most {usd(L.aiDailyBudgetUsd)} a day.</dd></div>
              <div><dt>The AI share is fixed</dt><dd>{L.aiSharePct}% of every fee claim, no more and no less.</dd></div>
            </dl>
            <p>
              Buying and burning have no size limit on purpose. Money that goes into buying the coin or destroying its supply cannot
              be used to take value out, so there is nothing there to fence in. Selling is what could hurt holders, so selling is
              where the limits are.
            </p>
          </section>

          <section id="stops">
            <h2>Safety stops</h2>
            <p>Four automatic brakes. They trip on their own and lift on their own. Nobody sets or clears them by hand.</p>
            <dl className="rule-list">
              {L.crashPausePct > 0 && <div><dt>Crash stop</dt><dd>If the price falls {L.crashPausePct}% from its ten-minute high, all buying pauses for {span(L.crashPauseSec)}. It will not throw the tank at a collapse.</dd></div>}
              {L.dailyLossPct > 0 && <div><dt>Daily loss stop</dt><dd>If trading loses {L.dailyLossPct}% of the tank in one day, buying to hold is off until the next day (UTC). It can still sell, burn, and buy to burn.</dd></div>}
              <div><dt>Stale prices</dt><dd>If no fresh price arrives from the chain, nothing is traded until one does.</dd></div>
              <div><dt>Failing transactions</dt><dd>Three failed transactions in a row put every move on hold for five minutes.</dd></div>
            </dl>
          </section>

          <section id="offline">
            <h2>If Astra goes quiet</h2>
            <p>Models have outages. {BRAND.name} is built to keep going without one.</p>
            <ul className="plain">
              <li><b>One missed answer:</b> nothing changes. The running strategy and its reflexes stay, and Astra is asked again shortly. The desk says it missed a call.</li>
              <li><b>Four missed answers in a row:</b> Safe mode takes over. It is a small fixed policy, not a model: buy back and burn part of a sharp drop, make a small buy and burn when the market has been quiet, and sell a little only when the price is well above cost.</li>
              <li><b>When Astra answers again:</b> it takes back control on its own.</li>
            </ul>
            <p>The same goes for the server. The engine saves its books as it runs, so after a restart or an update it carries on where it stopped.</p>
          </section>

          <section id="nobody">
            <h2>Nobody steers it</h2>
            <p>
              The live desk is a window, not a control panel. It has no buttons to buy, sell, pause, wake or nudge Astra. The server
              behind it only answers requests to read. It refuses anything that tries to change something. There is no admin page
              and no hidden switch on this site.
            </p>
            <p>
              What a person can do is limited to the setup: choosing the coin, the limits on this page, and whether transactions
              are really sent. Those are set once, before it starts, and they are the numbers you are reading here.
            </p>
          </section>

          <section id="verify">
            <h2>Check it yourself</h2>
            <p>You do not have to take the desk’s word for anything. Everything it shows can be checked against the chain.</p>
            <ul className="plain">
              <li><b>Every move has a transaction.</b> {live ? 'Each claim, buy, sell and burn on the desk links to it on Solscan.' : notLaunched ? 'The coin hasn’t launched yet, so there is nothing to link. Once it trades live, each claim, buy, sell and burn links to its transaction on Solscan.' : 'While it is unarmed, moves are simulated and marked as such, so there is nothing to link yet. Once it is live, each claim, buy, sell and burn links to its transaction on Solscan.'}</li>
              <li><b>The wallet is public.</b> Its balance, its token holdings and its full history are open to anyone.</li>
              <li><b>Burns are real.</b> A burn lowers the coin’s total supply, which you can read on the coin’s page.</li>
            </ul>
            {(wallet || mint) && (
              <div className="addresses">
                {wallet && (
                  <div className="address">
                    <span className="label">Wallet</span>
                    <div className="address-row"><code className="num" title={wallet}>{wallet}</code><CopyButton text={wallet} label="Copy the wallet address" /></div>
                    <div className="address-links"><Out href={accountUrl(wallet)}>Solscan</Out></div>
                  </div>
                )}
                {mint && (
                  <div className="address">
                    <span className="label">Coin</span>
                    <div className="address-row"><code className="num" title={mint}>{mint}</code><CopyButton text={mint} label="Copy the coin address" /></div>
                    <div className="address-links"><Out href={pumpUrl(mint)}>pump.fun</Out><Out href={tokenUrl(mint)}>Solscan</Out></div>
                  </div>
                )}
              </div>
            )}
          </section>

          <section id="honest">
            <h2>What this is not</h2>
            <div className="honest">
              <p><b>It is not outside demand.</b> {BRAND.name} buys with the coin’s own fees. Its trades are automated market making, not new buyers arriving.</p>
              <p><b>It is not a promise about the price.</b> Buying and burning reduce the supply. They do not guarantee that the price goes up, and the price can fall while it is doing both.</p>
              <p><b>It can lose.</b> Astra can be wrong. The rules limit how wrong, not whether.</p>
              <p><b>It is not financial advice.</b> Nothing on this site tells you to buy, hold or sell anything.</p>
            </div>
          </section>

          <section id="faq">
            <h2>Questions</h2>
            <details>
              <summary>Who holds the wallet’s key?</summary>
              <p>Whoever runs {BRAND.name} for this coin. The key sits on the server so the engine can sign its own transactions. That means the person who runs it could move funds out by hand. If that happened it would be visible on chain, and the desk would show the tank shrinking without counting it as a trade.</p>
            </details>
            <details>
              <summary>Can Astra drain the tank by selling?</summary>
              <p>No. One sell is at most {L.maxSellPctOfTank}% of the tank, it cannot move the price more than {L.maxSellImpactPct}%, {L.noSellBelowCost ? 'it cannot sell under its own cost, ' : ''}and there is a cap per hour. And what a sell brings in goes back into the tank, where it can only be used to buy or burn again.</p>
            </details>
            <details>
              <summary>Why does it sell at all?</summary>
              <p>A market maker that only buys runs out of money. Selling a little when buyers have pushed the price well above its cost refills the tank, so it has something to spend the next time the price drops.</p>
            </details>
            <details>
              <summary>Can it fake volume by trading with itself?</summary>
              <p>No. After a trade in one direction, the opposite trade is refused until the price has really moved {L.minReversalPct}% the right way. That rule cannot be turned off.</p>
            </details>
            <details>
              <summary>What happens when no fees come in?</summary>
              <p>The tank stops growing. Astra can keep working with what is in it. If the tank is empty, Astra sleeps and costs nothing until fees arrive again.</p>
            </details>
            <details>
              <summary>Does Astra see social media, news or other coins?</summary>
              <p>No. It sees only the briefing described above: this coin’s market, its own tank and history, and the rules.</p>
            </details>
            <details>
              <summary>What does “unarmed” mean?</summary>
              <p>A rehearsal mode. The engine watches the real market and builds real transactions, then simulates them against the chain instead of sending them. Everything on the desk behaves the same, but no money moves and the desk says so.</p>
            </details>
          </section>

          <div className="how-end">
            <Link to="/" className="btn">Watch it live<ArrowRight size={15} aria-hidden="true" /></Link>
          </div>
        </main>
      </div>

      <footer className="foot">
        <div className="foot-brand">
          <Logo />
          <div>
            <strong>{BRAND.name}</strong>
            <span>{BRAND.tagline}</span>
          </div>
        </div>
        <nav className="foot-links" aria-label="More">
          <Link to="/">Live desk</Link>
          {wallet && <Out href={accountUrl(wallet)}>Wallet on Solscan</Out>}
          {mint && <Out href={pumpUrl(mint)}>{ticker} on pump.fun</Out>}
          <Out href={`https://x.com/${BRAND.x}`}>@{BRAND.x} on X</Out>
        </nav>
        <p>{BRAND.name} trades with the coin’s own creator fees. Its trades are automated market making, not demand from buyers. Not financial advice.</p>
      </footer>
    </div>
  )
}
