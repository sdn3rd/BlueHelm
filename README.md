# BlueHelm

A gallery-first console for Bluesky. Turns your timeline into an auto-updating
tile gallery of posts and media with text / image / video and SFW / NSFW
filters — watch content flow in instead of scrolling a feed. Local-first: a
browser-only IndexedDB cache plus a stateless Cloudflare Worker for auth and a
write proxy. Your accounts and data stay in your browser.

## Stack

- `web/` — Vite + React 18 + TypeScript + Tailwind, Dexie for IndexedDB,
  Zustand for in-memory state, react-router-dom.
- `worker/` — Cloudflare Worker (Hono). Stateless. Proxies
  `com.atproto.server.createSession` / `refreshSession` and a generic
  `/api/xrpc` write endpoint with bearer auth.

No Cloudflare KV / D1 / R2 / Durable Objects. Every byte of persistence lives in
the user's browser IndexedDB (`bluehelm` database).

## Local dev

```bash
npm install
npm run dev
```

Worker runs on `127.0.0.1:3001`, web on `127.0.0.1:5173` (Vite proxies `/api`).

## Deploy

```bash
# Worker (stateless)
npm run deploy:worker
# → https://bluehelm-api.<your-workers-subdomain>.workers.dev

# Web (build with the prod API base, ship to Pages)
npm run build
npm run deploy:web
# → https://bluehelm.pages.dev
```

`wrangler` selects your Cloudflare account automatically when your login has a
single account; otherwise set `CLOUDFLARE_ACCOUNT_ID` in your environment.
Create your own D1 (`wrangler d1 create bluehelm-auth`), paste the printed id
into `worker/wrangler.jsonc`, and set the worker secrets — see
`web/.env.example` and `worker/.dev.vars.example`.
