-- BlueHelm auth: IDENTITY + CONSENT only. Operational data (Bluesky
-- accounts, automation, cache) stays browser-local — D1 is just the
-- registration + ToS/18+ audit trail the admin panel reads.

CREATE TABLE IF NOT EXISTS users (
  id            TEXT PRIMARY KEY,          -- u_<random>
  provider      TEXT NOT NULL,             -- google | yandex | apple | bluesky
  provider_sub  TEXT NOT NULL,             -- provider's stable subject (google/apple sub, yandex id, bsky did)
  email         TEXT,                      -- may be null (bluesky, or apple private-relay/declined)
  handle        TEXT,                      -- bluesky handle when provider=bluesky
  display_name  TEXT,
  created_at    INTEGER NOT NULL,          -- unix ms
  last_login_at INTEGER NOT NULL,
  UNIQUE (provider, provider_sub)
);

CREATE TABLE IF NOT EXISTS consents (
  id          TEXT PRIMARY KEY,            -- c_<random>
  user_id     TEXT NOT NULL,
  tos_version TEXT NOT NULL,               -- e.g. '2026-06-13'
  over18      INTEGER NOT NULL,            -- 0 | 1
  agreed_at   INTEGER NOT NULL,            -- unix ms
  ip          TEXT,                        -- best-effort, from CF-Connecting-IP
  user_agent  TEXT
);
CREATE INDEX IF NOT EXISTS idx_consents_user ON consents(user_id);

CREATE TABLE IF NOT EXISTS sessions (
  token      TEXT PRIMARY KEY,             -- opaque random bearer token
  user_id    TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
