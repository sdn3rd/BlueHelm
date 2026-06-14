import { api, withFreshAccess } from './client'
import { useAccounts } from '../store/accounts'

/**
 * Follow an actor immediately from the active (or a given) account by
 * writing an app.bsky.graph.follow record to that account's repo. Returns
 * the new follow record URI. Throws if there's no acting account or no
 * subject DID.
 *
 * Used by the gallery's per-tile Follow button — the same record the
 * scheduler writes for queued follows, but fired now.
 */
export async function followActor(
  subjectDid: string,
  accountId?: string,
): Promise<string> {
  const accounts = useAccounts.getState()
  const acc = accountId
    ? accounts.accounts.find((a) => a.id === accountId)
    : accounts.accounts.find((a) => a.id === accounts.activeId)
  if (!acc) throw new Error('no acting account — sign in first')
  if (!subjectDid) throw new Error('no subject DID to follow')
  const res = await withFreshAccess(acc.id, () =>
    api.xrpc<{ uri: string }>({
      accountId: acc.id,
      path: 'com.atproto.repo.createRecord',
      body: {
        repo: acc.did,
        collection: 'app.bsky.graph.follow',
        record: {
          $type: 'app.bsky.graph.follow',
          subject: subjectDid,
          createdAt: new Date().toISOString(),
        },
      },
    }),
  )
  return res.uri
}
