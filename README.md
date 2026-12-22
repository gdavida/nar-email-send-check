# NAR Email Send Check

Look up a member's email in Iterable and get a plain answer to "why didn't they get our email?"

One page, two modes: a single email, or a pasted list (up to 200). For each address it checks:

| Check | Source | Mirrors |
|---|---|---|
| Profile exists | `GET /api/users/getByEmail` | — |
| Suppression lists | `emailListIds` on the profile | Global Unsubscribes (2366266) |
| Bounces | `emailBounce` / `emailOpen` / `emailClick` events | Bounces 2026 (4480350) + Soft Bounces – Tiered Rolling Suppression (8418168) |
| Typo / fake domain | the address itself | Typo/Fake Emails (9883647) |
| Channel & message type opt-outs | `unsubscribedChannelIds` / `unsubscribedMessageTypeIds`, named via `worker/src/ids.js` | all 30 channels, transactional flagged |
| Skipped sends | `emailSendSkip` events, last 6 months | Iterable's own reason per skip — frequency cap, unsubscribed, bounce exclusion, duplicate… |

Status is one of **Suppressed** (blocked for all mail), **Partial opt-outs** (specific channels), **No suppression found**, **Not in Iterable**, **Invalid email**, **Error**. The reason column is never empty. Nothing is stored anywhere; results clear on reload. Print / PDF and Download CSV on every result.

## Layout

```
worker/   Cloudflare Worker — holds the Iterable key, exposes POST /api/check, serves web/ as static assets
  src/index.js     HTTP handler, Iterable calls, batching
  src/checks.js    all the logic (pure, unit-tested)
  src/config.js    list IDs, bounce tiers, typo regexes, windows
  src/ids.js       channel + message type names (generated from Iterable's Subscription Channels page)
  test/            node --test
web/      static front end (vanilla HTML/CSS/JS, NAR brand tokens)
```

## Deploy (Cloudflare)

```bash
cd worker
npm i -g wrangler          # once
wrangler login             # once
wrangler secret put ITERABLE_API_KEY   # Standard (server-side) key for the NAR project
wrangler secret put ACCESS_CODE        # optional shared passcode; skip if using Cloudflare Access
wrangler deploy
```

That gives a `*.workers.dev` URL serving both the UI and the API. To put it on a custom hostname, add a `routes` entry in `wrangler.toml` or a custom domain in the dashboard.

**Access.** Two options:
- **Cloudflare Access** (recommended): Zero Trust → Access → Applications → add the Worker's hostname, policy = emails ending in `@nar.realtor` / `@damselagency.com`. Then leave `ACCESS_CODE` unset.
- **Shared passcode**: set `ACCESS_CODE`; the page asks for it once per browser session.

## Local dev

```bash
cd worker && npm test                  # logic tests with fixtures
wrangler dev                           # http://localhost:8787 with the real Iterable key from .dev.vars
```

`.dev.vars` (gitignored): `ITERABLE_API_KEY=...`

## Keeping it aligned with Iterable

- `config.js` → `bounces.hardStates`: the list UI shows "HardBounce, +5"; add the other five `recipientState` values.
- `config.js` → `typo.domainRegex`: three patterns were truncated in the list UI (gmail, hotmail/outlook, compass); paste the full strings.
- `ids.js`: regenerate when channels or message types are added.
- `/api/events` returns at most 200 events; very active profiles may have older bounces or skips outside the window.
