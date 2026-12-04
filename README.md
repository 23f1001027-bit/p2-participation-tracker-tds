# P2 Participation Tracker

A small site for the TDS Project 2 **Participation Guess** question:

> How many students with @ds.study.iitm.ac.in emails will answer this question by the end of Sunday, 6 December 2026 (India time)?

Students sign in with Google. Only `@ds.study.iitm.ac.in` accounts are accepted. Students sign in only after sending their answer to the bot, and signing in counts them (they can undo it). Anyone can see the live count of unique students, and nothing else.

## How it works

- **Sign-in:** Google Identity Services. The server checks the ID token's signature, audience, `email_verified` and `hd` (hosted domain) claim, and the email suffix. A personal Gmail account is refused even if someone edits the front end.
- **Privacy:** emails are never stored. Each student is stored as `HMAC-SHA256(HASH_SALT, email)`, which is enough to avoid double counts but can't be reversed. The only thing the API exposes is the total.
- **Sessions:** an HMAC-signed, `HttpOnly` cookie that lasts 7 days. Nothing is stored server-side.
- **Storage:** Postgres when `DATABASE_URL` is set (on Render), otherwise `./data.json` (local development).
- **Deadline:** once `DEADLINE` passes, nobody can change their status. The count stays visible.

| Endpoint | Auth | Purpose |
|---|---|---|
| `GET /api/config` | none | Google client ID, domain, deadline |
| `POST /auth/google` | none | Swap a Google ID token for a session cookie |
| `POST /auth/logout` | none | Clear the cookie |
| `GET /api/me` | optional | `{ loggedIn, name, answered }` |
| `GET /api/count` | none | `{ count, lastUpdate }` |
| `POST /api/answered` | **student** | `{ answered: true/false }` |

## Run locally

```bash
cp .env.example .env   # fill GOOGLE_CLIENT_ID
npm install
node --env-file=.env server.js
```

Open http://localhost:3000. Add `http://localhost:3000` and `http://localhost` to the OAuth client's **Authorized JavaScript origins**.

## Deploy

See **[DEPLOY.md](DEPLOY.md)** for the Google Cloud and Render steps.

## Sign-ins chart (owner controls)

The chart at the bottom of the page shows how many students signed in during each block (default: four 6-hour blocks a day, IST), the busiest block, and a time-of-day breakdown (late night, morning, afternoon, evening). Sign-ins later undone still count as activity. It is read-only for visitors: they can hover or tap to read values, and open it as a table, but there are no filters or zoom. Only the site owner can change what it shows, by setting these environment variables on Render (service → **Environment**, then save; the site restarts):

| Variable | Default | What it does |
|---|---|---|
| `CHART_ENABLED` | `true` | Set to `false` to hide the chart |
| `CHART_BUCKET_MINUTES` | `360` | One bar per N minutes (minimum 5). 360 = four 6-hour blocks a day, aligned to IST. The time-of-day breakdown shows only when N divides 360 |
| `CHART_START` | first recorded change | Earliest time shown, e.g. `2026-12-04T00:00:00+05:30` |
| `CHART_END` | now (capped at `DEADLINE`) | Latest time shown |

History is stored as `(time, total count)` pairs; each step up in the total is one sign-in in the `count_history` table, with nothing linked to any student. On first run it is rebuilt from existing participants' `answered_at` times (undos made before then aren't in that rebuilt part).

## Staying awake on Render's free plan

The server pings its own public URL (`RENDER_EXTERNAL_URL`, set by Render) every 10 minutes so the free instance never sleeps. It stops by itself 2 hours after `DEADLINE`. Set `KEEP_AWAKE=false` to turn it off. The GitHub Actions keep-awake workflow is kept as a backup, but GitHub runs scheduled jobs on a best-effort basis.
