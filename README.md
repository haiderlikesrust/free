# Freewill

A market maker with a mind of its own. Freewill runs one pump.fun coin's market on its own: an AI
(Astra, through OpenRouter) decides when to buy, sell and burn, invents its own strategies, and
writes a plain reason next to every move on the chart. It trades with the coin's own creator fees:
80% of every claim is its tank, 20% pays for its thinking.

Nobody steers it. The page is read-only, and there is no pause button and no control endpoint.

- **Open budget.** There is no cap on how much it buys or burns.
- **A few rules in code.** It never trades against itself, selling stays limited, and its words are checked before they are published.
- **Safety stops.** It pauses itself on a crash, a large daily loss, stale prices or failing transactions.

Its trades are automated market making, not demand from buyers. Not financial advice.

## Run it

```bash
npm install
cp .env.example .env      # set MINT; leave ARMED=false
npm run engine            # the engine and its API
npm run dev               # the desk, on http://localhost:3000
```

With `ARMED=false` every transaction is built and simulated against the live chain and none is
sent. [SETUP.md](SETUP.md) covers the settings, the rules and going live.

## Checks

```bash
npm run check:engine      # types
npm run lint
npm run check:rules       # 34 checks of the rules, stops and hand-over against a fake market
```

## Deploy

Production runs on Dokploy as one Application built from the `Dockerfile`. Updates have no
downtime: the new version starts first and takes the engine over from the old one. Follow
[docs/DOKPLOY.md](docs/DOKPLOY.md); the environment template is
[deploy/dokploy.env.example](deploy/dokploy.env.example).

## Layout

| Path | What |
|---|---|
| `engine/` | The engine: the loop, the rules, Astra's briefing and answers, pump.fun transactions, the server |
| `src/desk/` | The desk: the page people watch |
| `deploy/`, `Dockerfile`, `docs/` | Production |
