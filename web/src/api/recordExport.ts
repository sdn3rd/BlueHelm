import { listAllCached, type CachedRecordRow } from '../cache/db'
import { COLLECTIONS } from './pull'

export type RecordExportKind = 'posts' | 'replies' | 'reposts'

export interface AccountRecordExport {
  handle: string
  did?: string
  kind: RecordExportKind
  exportedAt: string
  count: number
  records: Array<{
    uri: string
    cid: string | null
    rkey: string
    /** Raw atproto record value — preserved verbatim. */
    value: Record<string, unknown>
  }>
}

/** Pull every cached row for (handle, posts|replies|reposts) and build
 *  a JSON-serialisable export. Posts and replies share the same
 *  underlying collection (`app.bsky.feed.post`) and are split by
 *  presence of `reply.parent`. */
export async function buildAccountRecordExport(opts: {
  handle: string
  did?: string
  kind: RecordExportKind
}): Promise<AccountRecordExport> {
  const handle = opts.handle.toLowerCase()
  const collection =
    opts.kind === 'reposts' ? COLLECTIONS.reposts : COLLECTIONS.posts
  const rows = await listAllCached(handle, collection)
  const filtered = filterByKind(rows, opts.kind)
  return {
    handle,
    did: opts.did,
    kind: opts.kind,
    exportedAt: new Date().toISOString(),
    count: filtered.length,
    records: filtered.map((r) => ({
      uri: r.uri,
      cid: r.cid,
      rkey: r.rkey,
      value: r.value,
    })),
  }
}

function filterByKind(
  rows: CachedRecordRow[],
  kind: RecordExportKind,
): CachedRecordRow[] {
  if (kind === 'reposts') return rows
  if (kind === 'replies') {
    return rows.filter((r) => isReply(r.value))
  }
  return rows.filter((r) => !isReply(r.value))
}

function isReply(value: Record<string, unknown>): boolean {
  const reply = value.reply as { parent?: { uri?: string } } | undefined
  return !!reply?.parent?.uri
}

/** Trigger a download of a JSON blob with a sensible filename. */
export function downloadJson(filename: string, data: unknown): void {
  const blob = new Blob([JSON.stringify(data, null, 2)], {
    type: 'application/json',
  })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  URL.revokeObjectURL(url)
}
