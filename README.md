# P2 Participation Tracker

A small site for the TDS Project 2 **Participation Guess** question:

> How many students with @ds.study.iitm.ac.in emails will answer this question by the end of Sunday, 6 December 2026 (India time)?

Students sign in with Google. Only `@ds.study.iitm.ac.in` accounts are accepted. After they've sent `/answer participation N` to the bot, they click **"I've answered in the bot"**. Everyone who is signed in sees the live count of unique students who did, and nothing else.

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
| `GET /api/count` | **student** | `{ count, lastUpdate }` |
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
