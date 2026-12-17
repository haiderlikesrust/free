# Deploy Freewill on Dokploy (zero-downtime updates)

Freewill is one Docker image (the [`Dockerfile`](../Dockerfile) at the repo root): a Node server that
serves the desk and its read-only API and runs the engine. There is no database. The engine's memory
is one JSON file in a volume.

| Dokploy piece | What it is | Holds |
|---|---|---|
| **Application** `freewill` | This repository, built from the `Dockerfile` and run as a Docker Swarm service. Traefik sends `freewill.help` to it on port 3000. | The dev wallet's key and the OpenRouter key, at runtime only |
| **Volume** `freewill-data` at `/app/data` | The engine's memory and the lock that says which server owns the engine | Strategies, reflexes, thoughts, totals |
| **Volume** `freewill-static` at `/app/dist/assets` | Scripts, styles and fonts of this build and earlier ones | Nothing private |

## Why an Application and not Compose

A Dokploy **Docker Compose** service stops the old server and only then starts the new one, so the
site is down for the restart. A Dokploy **Application** runs as a Swarm service: Swarm can start the
new version first and stop the old one only after the new one is healthy. The settings below turn
that on.

### What happens on an update

1. **Build.** Dokploy builds the new image while the old version keeps running. If the build fails, nothing changes.
2. **Standby.** The new container starts, reads the coin from the chain and answers its health check. Only one server may run the engine (a lock file in `/app/data`), so it waits as a **standby**. Its health check counts that as healthy.
3. **Hand-over.** Swarm stops the old container. The old engine starts no new move, lets the transaction in flight land (8 seconds at most), saves its state and gives up the lock. The standby takes it within a quarter of a second, reads that state and carries on: same strategy, same reflexes, same counts. Requests that reach the standby during the hand-over wait a moment instead of failing.
4. **Open pages keep working.** Their live stream reconnects by itself. When a page sees that the server is a newer build, it reloads once into the new version.
5. **Rollback.** If the new version does not become healthy within a minute, Swarm puts the previous one back.

Two engines never trade at once: the one without the lock only waits. If an owner dies without
giving up the lock (a crash, a host reboot), the next server takes it after 15 seconds of silence.

## Set up

1. **Application.**
   - In your Dokploy project, choose **Create Service → Application** and name it `freewill`.
   - In **General**, set the provider to **Git** with `https://github.com/haiderlikesrust/free.git`, branch `main`. (The GitHub provider works too, once the Dokploy GitHub app has access to the repository.)
   - Set **Build Type** to **Dockerfile**, **Dockerfile Path** to `Dockerfile` and **Docker Context Path** to `.`.
2. **Environment.**
   - Paste [`deploy/dokploy.env.example`](../deploy/dokploy.env.example) and fill in `MINT`, `COIN_TICKER` and `RPC_URL`.
   - For the first deploy, keep `ARMED=false`. That gives a public desk where every trade is simulated against the live chain and none is sent.
   - Add the keys only when you are ready (see **Go live**). They are runtime variables. Never put them in **Build-time Arguments**.
3. **Volumes.** In **Advanced → Volumes**, add two **Volume Mounts**:
   - volume name `freewill-data`, mount path `/app/data`. **Required.** Without it every update starts from an empty memory, and the old and new server cannot see each other's lock.
   - volume name `freewill-static`, mount path `/app/dist/assets`. Keeps earlier builds' files, so a page opened just before an update never asks for a script that is gone.
4. **Domain.**
   - In **Domains**, add `freewill.help` with path `/`, container port **3000**, and HTTPS with Let's Encrypt. Point the domain's DNS (an `A` record) at the server.
   - For `www.freewill.help`, add it the same way, then add a "www to non-www" redirect under **Advanced → Redirects**.
5. **Zero-downtime settings.** In **Advanced → Cluster Settings**:
   - **Replicas:** leave it at `1`. Only one server can own the engine; a second replica would only wait in standby.
   - **Swarm Settings → Update Config:**
     ```json
     { "Parallelism": 1, "Delay": 0, "FailureAction": "rollback", "Monitor": 60000000000, "MaxFailureRatio": 0, "Order": "start-first" }
     ```
   - **Swarm Settings → Rollback Config:**
     ```json
     { "Parallelism": 1, "Delay": 0, "FailureAction": "pause", "Monitor": 60000000000, "MaxFailureRatio": 0, "Order": "start-first" }
     ```
   - **Health Check:** the same check that is built into the image. Paste it anyway, so an update never starts without one:
     ```json
     { "Test": ["CMD", "node", "-e", "fetch('http://127.0.0.1:3000/api/health').then(r => process.exit(r.ok ? 0 : 1), () => process.exit(1))"], "Interval": 5000000000, "Timeout": 3000000000, "StartPeriod": 60000000000, "Retries": 3 }
     ```
   - **Swarm Settings → Stop Grace Period:** `30000000000` (30 s). The old server needs up to 10 s to let a transaction land, save and hand over; Swarm's default of 10 s would cut that short.
   - Durations in these fields are in nanoseconds (5000000000 = 5 s).
   - Newer Dokploy versions show these as forms instead of JSON. The fields are the same: for the health check, add the four test commands one by one (`CMD`, `node`, `-e`, then the script), and choose **Start First** for the order in both configs.
6. **Deploy.** Click **Deploy** and follow the build log. Then open `https://freewill.help/api/health`. It should show `"ok": true`, `"state": "active"` and `"mode": "unarmed"`.
7. **Optional:** to deploy on every push, copy the webhook URL from the **Deployments** tab into the repository's GitHub settings (Webhooks). Without it, click **Deploy** after a push.

## Check an update yourself

Leave this running while you click **Deploy**. It should print only `200`, with an occasional slower response during the hand-over:

```bash
while true; do curl -s -o /dev/null -w '%{http_code} %{time_total}s\n' https://freewill.help/api/snapshot; sleep 0.5; done
```

The new container's log shows `[coordinator] standby: waiting for the running server to hand over the engine`, then `[coordinator] active`. The old one's shows `[coordinator] SIGTERM: handing over`.

## Go live

Do these yourself; keys go into Dokploy's Environment tab and nowhere else.

1. Set `RPC_URL` to a paid RPC, `OPENROUTER_API_KEY` and `PRIVATE_KEY` (the private key of the coin's dev wallet), then redeploy. Read the thought log on the desk while it is still unarmed.
2. That one wallet claims the creator fees, trades with 80% of them and keeps 20% aside for the AI ([SETUP.md](../SETUP.md), Going live). It needs a little SOL for network fees. To have the 20% sent to a second wallet, put its public address in `AI_WALLET`; it is paid each time the share has reached `AI_SEND_AT_SOL` (0.1 SOL).
3. Set `MINT`, `COIN_TICKER` and `COIN_NAME` to your coin.
4. Set `ARMED=true` and redeploy. The desk chip turns from "Unarmed" to "Live".

The budget is open: whatever is in that wallet, above the AI reserve and `LIMIT_RESERVE_SOL`, can be spent in one buy, and tokens it holds can be sold or burned.
Keep there only what Astra may use.

## Rules that keep updates seamless

- **Keep one replica.** A second one can only wait in standby.
- **Never point two apps at `freewill-data`.** They would take turns owning one engine's memory.
- **Changing settings needs a redeploy.** Settings are read when the server starts, and the redeploy goes through the same hand-over.
- **State changes must be additive.** After a rollback the previous version reads the state the new one saved; the engine fills in fields it does not find and ignores ones it does not know.
- **No `MINT`, no engine.** Leave it empty (or remove it) and redeploy: nothing trades, armed or not, and the site says the coin hasn't launched yet. `/api/health` shows `"state": "waiting"`.
- **Switching `ARMED` or `MINT` starts a fresh memory.** The saved state belongs to one coin in one mode.

Reference: [Dokploy zero downtime](https://docs.dokploy.com/docs/core/applications/zero-downtime), [Dokploy advanced settings](https://docs.dokploy.com/docs/core/applications/advanced).
