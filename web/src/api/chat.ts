import { api, rawXrpc, withFreshAccess } from './client'

// ─────────────────────────────────────────────────────────────────────────
// Bluesky DM (chat.bsky.*) read helpers.
//
// The chat service lives at `https://api.bsky.chat` (DID
// `did:web:api.bsky.chat`) — separate from the user's PDS. We mint a
// short-lived service-auth token via `com.atproto.server.getServiceAuth`
// on the user's PDS, then call the chat service directly with that
// token as Authorization bearer.
//
// We tried the simpler `Atproto-Proxy: did:web:api.bsky.chat#bsky_chat`
// header path against the PDS first — bsky.social returned
// MethodNotImplemented (the proxy didn't kick in), so this is the
// fallback that actually works.
//
// No persistence: callers fetch on demand and download the JSON. DMs
// can be sensitive so we intentionally don't cache them in IndexedDB.
// ─────────────────────────────────────────────────────────────────────────

const CHAT_SERVICE = 'https://api.bsky.chat'
const CHAT_AUD = 'did:web:api.bsky.chat'

/** Mint a chat service-auth token scoped to a single lxm. The atproto
 *  spec says these are short-lived (typically <=10 min). We don't try
 *  to cache them; one mint per page is cheap compared to the chat
 *  read itself. */
async function mintChatToken(accountId: string, lxm: string): Promise<string> {
  const exp = Math.floor(Date.now() / 1000) + 60 * 5
  const qs = new URLSearchParams({ aud: CHAT_AUD, lxm, exp: String(exp) })
  const resp = await withFreshAccess(accountId, () =>
    api.xrpc<{ token: string }>({
      accountId,
      method: 'GET',
      path: `com.atproto.server.getServiceAuth?${qs.toString()}`,
    }),
  )
  return resp.token
}

export interface ChatMember {
  did: string
  handle?: string
  displayName?: string
  avatar?: string
}

export interface ChatMessage {
  id?: string
  rev?: string
  text?: string
  sender?: { did: string }
  sentAt?: string
  embed?: unknown
  facets?: unknown
  $type?: string
}

export interface ChatConvo {
  id: string
  rev?: string
  members?: ChatMember[]
  lastMessage?: ChatMessage
  muted?: boolean
  unreadCount?: number
  lastReadId?: string
}

interface ListConvosResp {
  cursor?: string
  convos?: ChatConvo[]
}

interface GetMessagesResp {
  cursor?: string
  messages?: ChatMessage[]
}

/** Walk every page of the user's conversation list. */
export async function listAllConvos(accountId: string): Promise<ChatConvo[]> {
  const out: ChatConvo[] = []
  let cursor: string | undefined
  while (true) {
    const token = await mintChatToken(accountId, 'chat.bsky.convo.listConvos')
    const qs = new URLSearchParams({ limit: '100' })
    if (cursor) qs.set('cursor', cursor)
    const resp = await rawXrpc<ListConvosResp>({
      service: CHAT_SERVICE,
      bearerJwt: token,
      method: 'GET',
      path: `chat.bsky.convo.listConvos?${qs.toString()}`,
    })
    for (const c of resp.convos ?? []) out.push(c)
    if (!resp.cursor) break
    cursor = resp.cursor
  }
  return out
}

/** Walk every message in one conversation (oldest → newest). The chat
 *  service returns newest-first per page; we reverse at the end so the
 *  exported JSON reads in chronological order, which is what a human
 *  expects from a transcript. */
export async function getAllConvoMessages(
  accountId: string,
  convoId: string,
  onProgress?: (count: number) => void,
): Promise<ChatMessage[]> {
  const out: ChatMessage[] = []
  let cursor: string | undefined
  while (true) {
    const token = await mintChatToken(accountId, 'chat.bsky.convo.getMessages')
    const qs = new URLSearchParams({ convoId, limit: '100' })
    if (cursor) qs.set('cursor', cursor)
    const resp = await rawXrpc<GetMessagesResp>({
      service: CHAT_SERVICE,
      bearerJwt: token,
      method: 'GET',
      path: `chat.bsky.convo.getMessages?${qs.toString()}`,
    })
    for (const m of resp.messages ?? []) out.push(m)
    onProgress?.(out.length)
    if (!resp.cursor) break
    cursor = resp.cursor
  }
  return out.reverse()
}

export interface ExportedConvo {
  convoId: string
  members: ChatMember[]
  messageCount: number
  messages: ChatMessage[]
}

export interface ExportedConvosBundle {
  account: { did: string; handle: string }
  exportedAt: string
  convoCount: number
  totalMessages: number
  convos: ExportedConvo[]
}

/** "Other" participants in a convo — the users that aren't the
 *  exporting account. Used to name per-convo downloads. */
export function otherMembers(
  convo: ChatConvo,
  selfDid: string,
): ChatMember[] {
  return (convo.members ?? []).filter((m) => m.did !== selfDid)
}

export function convoFilenameSlug(convo: ChatConvo, selfDid: string): string {
  const others = otherMembers(convo, selfDid)
  if (others.length === 0) return convo.id
  const handles = others
    .map((m) => m.handle ?? m.did)
    .map((h) => h.replace(/[^a-z0-9._-]/gi, '_'))
    .join('+')
  return handles || convo.id
}
