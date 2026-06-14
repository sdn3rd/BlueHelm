# BlueHelm auth + D1 setup

The worker now ships an identity/consent backend: sign in with **Google,
Yandex, Apple, or Bluesky**, agree to ToS + confirm 18+, and an **admin**
(you) gets a panel over the D1 audit data. D1 stores **identity + consent
only** — operational data (Bluesky accounts, automation, cache) stays
browser-local.

Until D1 is bound + secrets are set, every `/api/auth/*`, `/api/me`,
`/api/consent`, `/api/admin/*` route returns **503** and the rest of the
worker (xrpc/blob proxy, cron) is unaffected. So you can deploy any time;
auth simply lights up once provisioned.

All commands run from `worker/`.

---

## 1. Create the D1 database

```bash
npx wrangler d1 create bluehelm-auth
```

Copy the `database_id` it prints and add this block to `wrangler.jsonc`:

```jsonc
"d1_databases": [
  { "binding": "DB", "database_name": "bluehelm-auth", "database_id": "<paste-id>" }
],
```

Apply the schema (remote = the deployed DB):

```bash
npx wrangler d1 execute bluehelm-auth --remote --file=migrations/0001_init.sql
```

## 2. Core secrets

```bash
# 32+ random chars — signs the OAuth `state` (CSRF). e.g. `openssl rand -hex 32`
npx wrangler secret put SESSION_SECRET

# the admin — gets /admin. Stored server-side only, never sent to clients.
npx wrangler secret put ADMIN_EMAIL          # contact@bluehelm.app
```

Add these **non-secret** vars to `wrangler.jsonc` `"vars"` (override the
defaults baked into the code):

```jsonc
"APP_ORIGIN": "https://bluehelm.app",   // where the OAuth callback bounces back
"TOS_VERSION": "2026-06-13"             // bump to force re-consent
```

> **Your worker origin** (`WORKER` below, used in every redirect URI) is the
> custom domain `https://api.bluehelm.app` (set via the `routes` custom_domain
> in wrangler.jsonc; the workers.dev URL still works as a fallback).
> So e.g. the Google redirect URI is
> `https://api.bluehelm.app/api/auth/google/callback`.

## 3. Providers

Bluesky needs **nothing** — it reuses the existing login (the handle's DID
is the identity). For the three OAuth providers:

### Google
1. Google Cloud Console → APIs & Services → OAuth consent screen (External).
2. Credentials → Create OAuth client ID → **Web application**.
3. Authorized redirect URI: `WORKER/api/auth/google/callback`
4. ```bash
   npx wrangler secret put GOOGLE_CLIENT_ID
   npx wrangler secret put GOOGLE_CLIENT_SECRET
   ```

### Yandex
1. https://oauth.yandex.com → Create app → **Web services**.
2. Callback URI: `WORKER/api/auth/yandex/callback`
3. Permissions: **Access to email address** (`login:email`) + login info.
4. ```bash
   npx wrangler secret put YANDEX_CLIENT_ID
   npx wrangler secret put YANDEX_CLIENT_SECRET
   ```

### Apple  (needs an Apple Developer account — $99/yr)
1. developer.apple.com → Certificates, IDs & Profiles.
2. Identifiers → **Services ID** (e.g. `app.bluehelm.web`) → enable
   *Sign in with Apple* → configure:
   - Domains: `bluehelm.app` (and the worker domain)
   - Return URL: `WORKER/api/auth/apple/callback`
3. Keys → **+** → enable *Sign in with Apple* → download the `.p8`. Note the
   **Key ID** and your **Team ID**.
4. ```bash
   npx wrangler secret put APPLE_CLIENT_ID      # the Services ID, e.g. app.bluehelm.web
   npx wrangler secret put APPLE_TEAM_ID
   npx wrangler secret put APPLE_KEY_ID
   npx wrangler secret put APPLE_PRIVATE_KEY     # paste the FULL .p8 contents incl. BEGIN/END lines
   ```

## 4. Deploy

```bash
npx wrangler deploy
```

## 5. Verify

- `GET WORKER/api/me` → `{ "user": null, "tosVersion": "…" }` (200, not 503) ⇒ D1 is bound.
- Visit the app, click a provider, complete the flow → you land back on
  `APP_ORIGIN/#auth=<token>`; the SPA stores it and `/api/me` returns your user.
- Sign in as `ADMIN_EMAIL` (via Google) → `/admin` lists registered users +
  their ToS/18+ consent rows.

---

## Endpoint reference

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/me` | current user + consent + `isAdmin` + `tosVersion` |
| POST | `/api/auth/logout` | revoke the bearer session |
| POST | `/api/consent` | `{ over18: true }` → record ToS + 18+ |
| POST | `/api/auth/bluesky` | `{ service, accessJwt }` → verify + session |
| GET | `/api/auth/:provider/start` | redirect to google/yandex/apple |
| GET\|POST | `/api/auth/:provider/callback` | exchange → `APP_ORIGIN/#auth=<token>` |
| GET | `/api/admin/users` | (admin) registered users |
| GET | `/api/admin/consents` | (admin) consent audit rows |

Sessions are opaque bearer tokens (30-day TTL) in the `sessions` table; the
SPA stores the token and sends `Authorization: Bearer <token>`.
