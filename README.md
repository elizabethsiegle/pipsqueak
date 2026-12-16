# Pipsqueak

Pipsqueak is a Discord Activity for daily domino logic puzzles. Cover the board with your tray and satisfy every colored region. Each difficulty has its own timer. Inside Discord, each also has its own leaderboard, streak, and score history.

The standalone page saves guest progress on the device. Inside Discord, players see one another’s progress, start a synchronized race, compare daily times, and share their results in the channel. The layout and social play take inspiration from [Disconnections](https://disconnections.app/). Pipsqueak generates its own boards and uses its own artwork, type, and interface.

## Run locally

Use Node.js 22.13 or later and npm. Run these commands from the repository root.

```sh
npm ci
npm run dev
```

Open **http://localhost:8787**. The dev command builds Vite’s static assets and starts Wrangler with local SQLite-backed Durable Objects. Guest play works immediately. Wrangler rebuilds Worker changes automatically. For frontend hot reload, keep Wrangler running and run `npm run dev:web` in a second terminal. Open the Vite URL it prints. To update the assets served by Wrangler, run `npm run build:web`.

| Directory | Contents |
| --- | --- |
| `generator/` | Shared rules, independent validator, backtracking solver, difficulty classifier, seeded generator, calendar CLI and tests |
| `web/` | Vite and React client, touch and keyboard board, guest persistence, Discord SDK, room and standings |
| `worker/` | HTTP API, OAuth and slash commands, three Durable Object classes, bundled calendar and Workers runtime tests |
| `scripts/` | Slash-command registration |
| `wrangler.toml` | Assets, timezone, SQLite migrations, bindings and Cron Trigger |

## Play

Drag a domino onto two adjacent cells, or tap a tray domino and then tap the cell for its first half. On the board or a selected tray domino, tap the left or top half to rotate and the right or bottom half to flip. Drag a placed domino back to the tray to remove it. Each region has a pattern, a boundary, and a clue. Checks and crosses supplement the live feedback colors. Turn feedback off in Settings.

With a keyboard, Tab to a domino and press Enter. Arrow keys move the cursor. **R** rotates, **F** flips, **Enter** places, and **Delete** lifts the domino at the cursor. Undo, redo, and reset are available underneath the board. Reset is undoable and keeps the clock running.

## Daily calendar

The checked-in calendar contains **183 puzzles** from **December 15, 2026 through February 13, 2027**, inclusive. Generate another window before deploying later, or pass an output file to preview a batch.

```sh
npm run generate
npm run generate -- 2027-02-14 61
npm run generate -- 2027-02-14 3 /tmp/pips-preview.json
```

The default start is today in `America/Los_Angeles`. Set `PUZZLE_TIME_ZONE` for the CLI and set the same IANA timezone in Wrangler for the live Worker. Each date, difficulty, and edition has a deterministic seed. Bundled boards are materialized in SQLite on first access. The daily Cron Trigger maintains a 61-day window using resumable alarms. Missing dates can also be generated on demand. Published boards stay stable when a new calendar is deployed.

Open `/admin` on the standalone site to enter the admin secret, play through a future board, or replace its edition. The editor keeps its credential in memory. The authenticated admin API supports the same operations. Choose a future date within a year. Export `ADMIN_SECRET` locally and use the same value in the Worker. A replacement increments the edition and runs the generator and solver again.

```sh
curl -H "Authorization: Bearer $ADMIN_SECRET" \
  http://localhost:8787/api/admin/2027-02-15/medium
curl -X PUT -H "Authorization: Bearer $ADMIN_SECRET" \
  http://localhost:8787/api/admin/2027-02-15/medium
```

## Test in Discord

1. Create an application in the Discord Developer Portal. In **Installation**, enable **Guild Install** and **User Install**. Enable **Activities** and the desktop and mobile platforms. Keep the default Activity entry point. Install the application in a test server with `applications.commands` and the bot, granting View Channel and Send Messages for channel posting.
2. In **OAuth2 → Redirects**, add `https://127.0.0.1`. The Embedded App SDK handles the Activity redirect. Pipsqueak requests the `identify` scope.
3. Copy `.dev.vars.example` to `.dev.vars` and fill in the application ID, client secret, bot token, application public key, and an admin secret. Restart Wrangler. The client obtains the public application ID at runtime. The SDK needs that ID to initialize. The Vite build contains no configured credential values.
4. Install `cloudflared`. With Wrangler running, open a second terminal and run the tunnel command below. In **Activities → URL Mappings**, map prefix `/` to the tunnel hostname, such as `example.trycloudflare.com`. The Activity uses the same origin’s `/.proxy/` path for assets, API requests, avatars, and WebSockets.
5. In **General Information → Interactions Endpoint URL**, enter `https://YOUR-TUNNEL.trycloudflare.com/api/interactions`. Discord checks the endpoint with a signed ping. Keep Wrangler and the tunnel running during registration.
6. Register the slash command using the command below. Set `DISCORD_TEST_GUILD` in your shell for a guild-scoped test, or omit it for global registration. The registration script upserts the named command and preserves the Activity entry point.
7. Enable Discord Developer Mode and launch the activity in your test channel or call. Launch from a second account to see both avatars. The first connected player hosts races. Try **Race this board**, then compare progress, daily standings, and all-time stats from both clients.

```sh
cloudflared tunnel --url http://localhost:8787
```

```sh
node --env-file=.dev.vars scripts/register.mjs
```

DM and group-DM results use the verified channel ID. If a bot cannot post in a particular channel, players can copy their result from the solve screen. The OAuth exchange, instance membership check, interaction verification, and channel message calls run in the Worker. [Discord Activity setup](https://docs.discord.com/developers/activities/building-an-activity) · [Activity networking](https://docs.discord.com/developers/activities/development-guides/networking) · [Instance membership verification](https://docs.discord.com/developers/activities/development-guides/multiplayer-experience)

## Verify and deploy

```sh
npm test
npm run build
```

The test suite exercises every bundled puzzle and runs integration tests inside workerd using `@cloudflare/vitest-pool-workers`. The build produces the React assets, regenerates Worker bindings, checks all three workspaces with TypeScript, and packages a dry-run deployment.

Authenticate Wrangler against your intended Cloudflare account, then deploy the Worker. The first deployment creates its three SQLite-backed Durable Object namespaces. The guest experience is available as soon as deployment finishes.

Entire’s live Activity uses the existing Worker named `pipsqueak-playtest`. The checked-in Wrangler configuration targets this Worker, including its leaderboard storage and daily puzzle top-up. Its Activity root maps to `pipsqueak-playtest.lizzie-siegle5086.workers.dev`. Its interactions endpoint is `/api/interactions` on the same host. Subsequent releases use `npm run deploy` and keep the existing secrets and server-scoped command.

```sh
npx wrangler login
npm run deploy
npx wrangler secret put DISCORD_CLIENT_ID
npx wrangler secret put DISCORD_CLIENT_SECRET
npx wrangler secret put DISCORD_BOT_TOKEN
npx wrangler secret put DISCORD_PUBLIC_KEY
npx wrangler secret put ADMIN_SECRET
```

For a new Discord installation, replace the tunnel hostname in the Activity URL mapping and Interactions Endpoint URL with the deployed Worker hostname. Register the command in your chosen guild, or register it globally for a public release. Run `npm run types` when bindings change. Local development vars and local Wrangler state are ignored by Git. [Worker secrets](https://developers.cloudflare.com/workers/configuration/secrets/) · [Wrangler configuration](https://developers.cloudflare.com/workers/wrangler/configuration/)

See [DESIGN.md](DESIGN.md) for the puzzle model, room messages, timing rules, and storage schema.
