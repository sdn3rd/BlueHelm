// D1 access for the auth/consent tables. Identity + consent only.
import { randomToken } from './session'

export interface UserRow {
  id: string
  provider: string
  provider_sub: string
  email: string | null
  handle: string | null
  display_name: string | null
  created_at: number
  last_login_at: number
}

export interface ConsentRow {
  id: string
  user_id: string
  tos_version: string
  over18: number
  agreed_at: number
  ip: string | null
  user_agent: string | null
}

const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000 // 30 days

/** Find-or-create a user by (provider, provider_sub); refresh mutable
 *  fields + last_login on return. */
export async function upsertUser(
  db: D1Database,
  u: {
    provider: string
    provider_sub: string
    email?: string | null
    handle?: string | null
    display_name?: string | null
  },
): Promise<UserRow> {
  const now = Date.now()
  const existing = await db
    .prepare('SELECT * FROM users WHERE provider=? AND provider_sub=?')
    .bind(u.provider, u.provider_sub)
    .first<UserRow>()
  if (existing) {
    await db
      .prepare(
        'UPDATE users SET email=COALESCE(?,email), handle=COALESCE(?,handle), display_name=COALESCE(?,display_name), last_login_at=? WHERE id=?',
      )
      .bind(
        u.email ?? null,
        u.handle ?? null,
        u.display_name ?? null,
        now,
        existing.id,
      )
      .run()
    return {
      ...existing,
      email: u.email ?? existing.email,
      handle: u.handle ?? existing.handle,
      display_name: u.display_name ?? existing.display_name,
      last_login_at: now,
    }
  }
  const id = 'u_' + randomToken(12)
  await db
    .prepare(
      'INSERT INTO users (id, provider, provider_sub, email, handle, display_name, created_at, last_login_at) VALUES (?,?,?,?,?,?,?,?)',
    )
    .bind(
      id,
      u.provider,
      u.provider_sub,
      u.email ?? null,
      u.handle ?? null,
      u.display_name ?? null,
      now,
      now,
    )
    .run()
  return {
    id,
    provider: u.provider,
    provider_sub: u.provider_sub,
    email: u.email ?? null,
    handle: u.handle ?? null,
    display_name: u.display_name ?? null,
    created_at: now,
    last_login_at: now,
  }
}

export async function createSession(
  db: D1Database,
  userId: string,
): Promise<string> {
  const token = randomToken(32)
  const now = Date.now()
  await db
    .prepare(
      'INSERT INTO sessions (token, user_id, created_at, expires_at) VALUES (?,?,?,?)',
    )
    .bind(token, userId, now, now + SESSION_TTL_MS)
    .run()
  return token
}

export async function getSessionUser(
  db: D1Database,
  token: string,
): Promise<UserRow | null> {
  const s = await db
    .prepare('SELECT user_id, expires_at FROM sessions WHERE token=?')
    .bind(token)
    .first<{ user_id: string; expires_at: number }>()
  if (!s || s.expires_at < Date.now()) return null
  return await db
    .prepare('SELECT * FROM users WHERE id=?')
    .bind(s.user_id)
    .first<UserRow>()
}

export async function deleteSession(db: D1Database, token: string): Promise<void> {
  await db.prepare('DELETE FROM sessions WHERE token=?').bind(token).run()
}

export async function latestConsent(
  db: D1Database,
  userId: string,
): Promise<ConsentRow | null> {
  return await db
    .prepare(
      'SELECT * FROM consents WHERE user_id=? ORDER BY agreed_at DESC LIMIT 1',
    )
    .bind(userId)
    .first<ConsentRow>()
}

export async function recordConsent(
  db: D1Database,
  c: {
    user_id: string
    tos_version: string
    over18: boolean
    ip?: string | null
    user_agent?: string | null
  },
): Promise<void> {
  await db
    .prepare(
      'INSERT INTO consents (id, user_id, tos_version, over18, agreed_at, ip, user_agent) VALUES (?,?,?,?,?,?,?)',
    )
    .bind(
      'c_' + randomToken(12),
      c.user_id,
      c.tos_version,
      c.over18 ? 1 : 0,
      Date.now(),
      c.ip ?? null,
      c.user_agent ?? null,
    )
    .run()
}

export async function listUsers(db: D1Database): Promise<UserRow[]> {
  const r = await db
    .prepare('SELECT * FROM users ORDER BY created_at DESC LIMIT 1000')
    .all<UserRow>()
  return r.results ?? []
}

export async function listConsents(db: D1Database): Promise<ConsentRow[]> {
  const r = await db
    .prepare('SELECT * FROM consents ORDER BY agreed_at DESC LIMIT 5000')
    .all<ConsentRow>()
  return r.results ?? []
}
