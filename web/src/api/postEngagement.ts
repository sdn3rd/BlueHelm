import { api, withFreshAccess } from './client'

export interface ActorLite {
  did: string
  handle: string
  displayName?: string
  avatar?: string
}

export interface LikeEntry {
  actor: ActorLite
  createdAt: string
}

export interface QuotePost {
  uri: string
  cid: string
  author: ActorLite
  text: string
  indexedAt: string
}

interface ArgsBase {
  accountId: string
  postUri: string
}

/** app.bsky.feed.getLikes — one page (no auto-paginate). */
export async function fetchLikes(
  args: ArgsBase & { limit?: number },
): Promise<LikeEntry[]> {
  const { accountId, postUri, limit = 100 } = args
  const r = await withFreshAccess(accountId, () =>
    api.xrpc<{ likes?: Array<{ actor: ActorLite; createdAt?: string }> }>({
      accountId,
      method: 'GET',
      path:
        'app.bsky.feed.getLikes?uri=' +
        encodeURIComponent(postUri) +
        `&limit=${limit}`,
    }),
  )
  return (r.likes ?? []).map((l) => ({
    actor: l.actor,
    createdAt: l.createdAt ?? '',
  }))
}

/** app.bsky.feed.getRepostedBy — one page. */
export async function fetchReposters(
  args: ArgsBase & { limit?: number },
): Promise<ActorLite[]> {
  const { accountId, postUri, limit = 100 } = args
  const r = await withFreshAccess(accountId, () =>
    api.xrpc<{ repostedBy?: ActorLite[] }>({
      accountId,
      method: 'GET',
      path:
        'app.bsky.feed.getRepostedBy?uri=' +
        encodeURIComponent(postUri) +
        `&limit=${limit}`,
    }),
  )
  return r.repostedBy ?? []
}

/** app.bsky.feed.getQuotes — one page. Returns posts (not actors). */
export async function fetchQuotes(
  args: ArgsBase & { limit?: number },
): Promise<QuotePost[]> {
  const { accountId, postUri, limit = 25 } = args
  const r = await withFreshAccess(accountId, () =>
    api.xrpc<{
      posts?: Array<{
        uri: string
        cid: string
        author: ActorLite
        record?: { text?: string }
        indexedAt: string
      }>
    }>({
      accountId,
      method: 'GET',
      path:
        'app.bsky.feed.getQuotes?uri=' +
        encodeURIComponent(postUri) +
        `&limit=${limit}`,
    }),
  )
  return (r.posts ?? []).map((p) => ({
    uri: p.uri,
    cid: p.cid,
    author: p.author,
    text: p.record?.text ?? '',
    indexedAt: p.indexedAt,
  }))
}
