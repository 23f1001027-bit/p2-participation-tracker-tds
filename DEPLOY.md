# Deploying to Render

It takes about 10 minutes. The order matters: you need the Render URL before you can finish the Google setup.

## 1. Create the Google OAuth Client ID

1. Go to https://console.cloud.google.com/ and create a project (e.g. `p2-tracker`).
2. **APIs & Services → OAuth consent screen**
   - User type: **External**. Your IITM account can't usually pick *Internal*, and the server enforces the domain anyway.
   - App name `P2 Participation Tracker`, plus your support email and developer email.
   - Scopes: leave the defaults (`openid`, `email`, `profile`).
   - **Publish the app** (Audience → *Publish app* → *In production*). While it's in *Testing*, only the test users you list can sign in. With only these basic scopes, no Google verification is needed.
3. **APIs & Services → Credentials → Create credentials → OAuth client ID**
   - Application type: **Web application**
   - **Authorized JavaScript origins:** leave it empty for now. You'll add the Render URL in step 3.
   - Authorized redirect URIs: none needed.
   - Click **Create** and copy the **Client ID** (`…apps.googleusercontent.com`). You don't need the client secret.

## 2. Create the Render services (Blueprint)

1. Sign in at https://dashboard.render.com with GitHub. Allow Render to access the `p2-participation-tracker-tds` repo.
2. **New + → Blueprint** → pick `23f1001027-bit/p2-participation-tracker-tds` → branch `main`.
3. Render reads `render.yaml` and plans two resources:
   - `p2-participation-tracker`: a free Node web service
   - `p2-participation-db`: a free Postgres database
4. It asks for **GOOGLE_CLIENT_ID**: paste the Client ID from step 1. `SESSION_SECRET` and `HASH_SALT` are generated for you.
5. Click **Apply** and wait for the deploy to show **Live**. You get a URL like `https://p2-participation-tracker.onrender.com` (sometimes with a suffix).

> If you'd rather not use a Blueprint: create a **PostgreSQL** (Free) first. Then create a **Web Service** from the repo with Runtime `Node`, Build `npm install`, Start `npm start`, Instance type Free. Set these env vars: `NODE_ENV=production`, `GOOGLE_CLIENT_ID`, `SESSION_SECRET` (random), `HASH_SALT` (random), and `DATABASE_URL` (the database's **Internal** URL).

## 3. Connect Google to the Render URL

1. Back in Google Cloud → **Credentials** → your OAuth client.
2. Under **Authorized JavaScript origins**, add your exact Render URL, e.g. `https://p2-participation-tracker.onrender.com`. Use no trailing slash and no path.
3. Save. The change can take 5 minutes, occasionally longer.

## 4. Test it

- Open the site → **Sign in with Google** using a `@ds.study.iitm.ac.in` account. You should see the counter.
- Try a personal Gmail account. It should show *"Only @ds.study.iitm.ac.in accounts can use this tracker."*
- Click **I've answered in the bot**. The count goes up by 1. Click undo and it goes back down.

## Notes and gotchas

- **Cold starts:** a free Render web service sleeps after 15 min idle. The first visit after that takes ~30–50 s. To avoid it, point a free uptime pinger (e.g. UptimeRobot) at `https://<your-url>/healthz` every 10 min, or upgrade the instance.
- **Free Postgres expires 30 days after creation.** That's fine for a 6 Dec deadline, but export anything you want to keep.
- **Don't change `HASH_SALT`** once people have registered, or everyone would be counted again as new.
- `Error 400: origin_mismatch` in the Google popup means the origin in step 3 doesn't exactly match the URL in your address bar.
- Every push to `main` redeploys automatically.
