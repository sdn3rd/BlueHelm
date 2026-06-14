import { useState } from 'react'
import { db, countCached, listAllCached } from '../cache/db'
import { useAccounts } from '../store/accounts'
import { useUI } from '../store/ui'
import { useTabs } from '../store/tabs'
import { useActivityState } from '../store/activityState'
import { buildCacheExport } from '../api/cacheExport'
import {
  buildAccountRecordExport,
  downloadJson,
  type RecordExportKind,
} from '../api/recordExport'
import {
  convoFilenameSlug,
  getAllConvoMessages,
  listAllConvos,
  otherMembers,
  type ChatConvo,
  type ExportedConvo,
  type ExportedConvosBundle,
} from '../api/chat'
import { COLLECTIONS } from '../api/pull'
import {
  AGENT_RESPONSE_SCHEMA,
  newAgentId,
  useAiSettings,
  type AiAgent,
  type AiProvider,
} from '../store/aiSettings'

const PROVIDERS: { key: AiProvider; label: string }[] = [
  { key: 'openai', label: 'OpenAI' },
  { key: 'anthropic', label: 'Anthropic' },
  { key: 'gemini', label: 'Gemini' },
  { key: 'xai', label: 'xAI Grok' },
]

const DEFAULT_PROMPT = `You are a content agent for a Bluesky account.
Look at the supplied context (recent posts you wrote, the operator's open tabs, top engagement tags, and the operator's purpose for this account) and propose 1–5 actions to take in the next 24 hours.

Hard rules:
- Respond with STRICT JSON ONLY. No prose, no markdown, no code fences.
- Match the schema below exactly.
- Never schedule more than 1 post per hour per account.
- "text" fields must be <=300 graphemes (Bluesky post limit).
- For "like"/"repost", "targetUri" must be an at-uri to a feed post.
- For "follow"/"unfollow", "targetUri" must be a DID.

Schema:
${AGENT_RESPONSE_SCHEMA}`

export function Settings() {
  const reset = useAccounts((s) => s.reset)
  const accounts = useAccounts((s) => s.accounts)
  const groups = useAccounts((s) => s.groups)
  const blurAdult = useUI((s) => s.blurAdult)
  const setBlurAdult = useUI((s) => s.setBlurAdult)
  const agents = useAiSettings((s) => s.agents)
  const upsertAgent = useAiSettings((s) => s.upsert)
  const removeAgent = useAiSettings((s) => s.remove)
  const toggleAgent = useAiSettings((s) => s.toggle)
  const [editing, setEditing] = useState<AiAgent | null>(null)
  const tabs = useTabs((s) => s.tabs)
  const excludedTabs = useActivityState((s) => s.excludedTabs)
  const selectedTabs = tabs.filter(
    (t) => !excludedTabs.includes(t.handle.toLowerCase()),
  )
  const [exportDays, setExportDays] = useState(30)
  const [exporting, setExporting] = useState(false)
  const [exportSummary, setExportSummary] = useState<string | null>(null)

  async function exportCacheJson() {
    if (selectedTabs.length === 0) {
      setExportSummary(
        tabs.length === 0
          ? 'no tabs to export — open at least one profile tab first.'
          : 'every tab is deselected from the activity view — re-select at least one to export.',
      )
      return
    }
    setExporting(true)
    setExportSummary(null)
    try {
      const data = await buildCacheExport(
        selectedTabs.map((t) => ({ handle: t.handle })),
        exportDays,
      )
      const blob = new Blob([JSON.stringify(data, null, 2)], {
        type: 'application/json',
      })
      const url = URL.createObjectURL(blob)
      const ts = new Date().toISOString().slice(0, 10).replace(/-/g, '')
      const a = document.createElement('a')
      a.href = url
      a.download = `bluehelm-cache-${exportDays}d-${ts}.json`
      document.body.appendChild(a)
      a.click()
      a.remove()
      URL.revokeObjectURL(url)
      const total =
        data.totals.post +
        data.totals.repost +
        data.totals.like +
        data.totals.follow +
        data.totals.block
      const mb = blob.size / (1024 * 1024)
      setExportSummary(
        `✓ exported ${total.toLocaleString()} records across ${data.totals.tabs} tabs · ${mb.toFixed(2)} MB`,
      )
    } catch (e) {
      setExportSummary(`export failed: ${e instanceof Error ? e.message : String(e)}`)
    } finally {
      setExporting(false)
    }
  }

  async function nuke() {
    if (!confirm('Wipe ALL local cache (accounts, scheduled actions, records)?')) return
    reset()
    await db.delete()
    location.reload()
  }

  function startNew() {
    setEditing({
      id: newAgentId(),
      name: 'new agent',
      provider: 'openai',
      apiKey: '',
      model: '',
      systemPrompt: DEFAULT_PROMPT,
      cadenceMin: 0,
      enabled: false,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    })
  }

  return (
    <main className="mx-auto max-w-3xl space-y-3 p-4 text-sm">
      <PerAccountRecordsExport />
      <DmsExport />

      <div
        className="glass p-4"
        style={{ borderColor: '#41526e' }}
      >
        <h2 className="mb-1 text-base font-bold">📦 export cache (JSON)</h2>
        <p className="text-xs text-ink-300">
          Download a JSON snapshot of every open tab's cached records (posts /
          replies / reposts / likes / follows / blocks) inside the chosen day
          window. Image bytes are NOT included — each image is represented by
          its alt-text and any tags. Safe to share or feed to an LLM.
        </p>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-1.5 text-xs">
            <span className="text-ink-400">days back:</span>
            <input
              type="range"
              min={1}
              max={30}
              value={exportDays}
              onChange={(e) => setExportDays(Number(e.target.value))}
              className="accent-[color:var(--accent-strong)]"
            />
            <span className="font-mono text-white">{exportDays}</span>
          </label>
          <button
            type="button"
            className="glass-button text-xs"
            onClick={() => void exportCacheJson()}
            disabled={exporting || selectedTabs.length === 0}
            style={{
              borderColor: '#41526e',
              color: 'var(--accent-strong)',
            }}
            title="only tabs currently SELECTED on the activity view are included. unselect a tab there to exclude it from this export."
          >
            {exporting ? 'packing…' : `📦 download (${exportDays}d)`}
          </button>
          <span className="text-[10px] text-ink-500">
            {selectedTabs.length} of {tabs.length} tab
            {tabs.length === 1 ? '' : 's'} selected (deselected ones are skipped)
          </span>
        </div>
        {exportSummary ? (
          <div
            className={`mt-2 rounded-md border px-2 py-1 text-[11px] ${
              exportSummary.startsWith('✓')
                ? 'border-emerald-400/30 bg-emerald-500/10 text-emerald-100'
                : 'border-amber-400/30 bg-amber-500/10 text-amber-100'
            }`}
          >
            {exportSummary}
          </div>
        ) : null}
      </div>

      <div className="glass p-4">
        <h2 className="mb-1 text-base font-bold">storage</h2>
        <p className="text-xs text-ink-300">
          Records / sessions / scheduled actions live in this browser's IndexedDB
          (database name <code className="font-mono">bluehelm</code>). Per the new
          AI/media phase, queued media will live in an R2 bucket — see{' '}
          <code className="font-mono">BACKLOG.md</code> § Phase 9 for status.
        </p>
        <button
          type="button"
          onClick={nuke}
          className="glass-button mt-3 text-xs"
          style={{ borderColor: '#f87171', color: '#fda4af' }}
        >
          wipe local data
        </button>
      </div>

      <div className="glass p-4">
        <h2 className="mb-1 text-base font-bold">display</h2>
        <label className="mt-2 flex items-start gap-2 text-xs">
          <input
            type="checkbox"
            checked={blurAdult}
            onChange={(e) => setBlurAdult(e.target.checked)}
            className="mt-0.5"
          />
          <span>
            <strong className="text-white">blur adult-labelled tiles</strong>
            <span className="block text-[11px] text-ink-300">
              When on, gallery tiles + the lightbox blur posts whose AppView
              labels mark them adult (porn / sexual / nudity / graphic-media
              / nsfw etc) until you click them. Default <strong>off</strong> —
              this is your local cache, not a public feed reader.
            </span>
          </span>
        </label>
      </div>

      <div className="glass p-4">
        <div className="mb-2 flex items-baseline justify-between">
          <h2 className="text-base font-bold">AI agents</h2>
          <button type="button" onClick={startNew} className="glass-button text-xs">
            + new agent
          </button>
        </div>
        <p className="mb-3 text-xs text-ink-300">
          Agents call your supplied LLM with a custom prompt and a strict JSON
          contract. The agent's response is parsed and turned into queued
          actions (posts, replies, likes, follows). Scope an agent globally,
          per-group, or per-account. The runner picks the most specific match.
        </p>

        {agents.length === 0 ? (
          <div className="rounded-xl border border-white/10 bg-white/5 p-3 text-xs text-ink-300">
            no agents configured yet.
          </div>
        ) : (
          <ul className="space-y-2">
            {agents.map((a) => {
              const scope = a.accountId
                ? `@${accounts.find((x) => x.id === a.accountId)?.handle ?? a.accountId}`
                : a.groupId
                  ? `group: ${groups.find((g) => g.id === a.groupId)?.name ?? a.groupId}`
                  : 'global'
              return (
                <li
                  key={a.id}
                  className="flex flex-wrap items-center gap-2 rounded-xl border border-white/10 bg-black/20 p-3 text-xs"
                >
                  <span className="font-bold">{a.name}</span>
                  <span className="rounded-full border border-white/10 bg-white/5 px-2 py-0.5 text-[10px]">
                    {a.provider}
                    {a.model ? ` · ${a.model}` : ''}
                  </span>
                  <span className="rounded-full border border-white/10 bg-white/5 px-2 py-0.5 text-[10px]">
                    {scope}
                  </span>
                  {a.cadenceMin > 0 ? (
                    <span className="rounded-full border border-white/10 bg-white/5 px-2 py-0.5 text-[10px]">
                      every {a.cadenceMin} min
                    </span>
                  ) : (
                    <span className="rounded-full border border-white/10 bg-white/5 px-2 py-0.5 text-[10px]">
                      manual
                    </span>
                  )}
                  <span
                    className={`rounded-full border px-2 py-0.5 text-[10px] ${
                      a.enabled
                        ? 'border-emerald-400/30 bg-emerald-500/10 text-emerald-100'
                        : 'border-white/10 bg-white/5 text-ink-300'
                    }`}
                  >
                    {a.enabled ? 'enabled' : 'disabled'}
                  </span>
                  <span className="ml-auto flex gap-1">
                    <button
                      type="button"
                      className="glass-button text-xs"
                      onClick={() => toggleAgent(a.id)}
                    >
                      {a.enabled ? 'disable' : 'enable'}
                    </button>
                    <button
                      type="button"
                      className="glass-button text-xs"
                      onClick={() => setEditing({ ...a })}
                    >
                      edit
                    </button>
                    <button
                      type="button"
                      className="glass-button text-xs"
                      onClick={() => {
                        if (confirm(`Delete agent "${a.name}"?`)) removeAgent(a.id)
                      }}
                    >
                      ✕
                    </button>
                  </span>
                </li>
              )
            })}
          </ul>
        )}
      </div>

      <div className="glass p-4 text-xs text-ink-300">
        <h2 className="mb-1 text-base font-bold text-ink-100">about</h2>
        <p>
          BlueHelm · v0.2.0-alpha · static{' '}
          <code className="font-mono">BACKLOG.md</code> tracks features.
        </p>
      </div>

      {editing ? (
        <AgentEditor
          agent={editing}
          accounts={accounts}
          groups={groups}
          onClose={() => setEditing(null)}
          onSave={(next) => {
            upsertAgent(next)
            setEditing(null)
          }}
        />
      ) : null}
    </main>
  )
}

function AgentEditor({
  agent,
  accounts,
  groups,
  onClose,
  onSave,
}: {
  agent: AiAgent
  accounts: ReturnType<typeof useAccounts.getState>['accounts']
  groups: ReturnType<typeof useAccounts.getState>['groups']
  onClose: () => void
  onSave: (a: AiAgent) => void
}) {
  const [draft, setDraft] = useState<AiAgent>(agent)
  function update(patch: Partial<AiAgent>) {
    setDraft({ ...draft, ...patch, updatedAt: Date.now() })
  }
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
      <div className="glass max-h-[90vh] w-full max-w-2xl overflow-y-auto p-4 text-sm">
        <h3 className="mb-2 text-base font-bold">edit agent</h3>

        <div className="mb-3 grid gap-2 sm:grid-cols-2">
          <label className="flex flex-col gap-1 text-[10px] uppercase tracking-widest text-ink-300">
            name
            <input
              className="glass-input"
              value={draft.name}
              onChange={(e) => update({ name: e.target.value })}
            />
          </label>
          <label className="flex flex-col gap-1 text-[10px] uppercase tracking-widest text-ink-300">
            provider
            <select
              className="glass-input"
              value={draft.provider}
              onChange={(e) => update({ provider: e.target.value as AiProvider })}
            >
              {PROVIDERS.map((p) => (
                <option key={p.key} value={p.key}>
                  {p.label}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-[10px] uppercase tracking-widest text-ink-300">
            api key
            <input
              type="password"
              className="glass-input"
              value={draft.apiKey}
              onChange={(e) => update({ apiKey: e.target.value })}
              placeholder="sk-…"
            />
          </label>
          <label className="flex flex-col gap-1 text-[10px] uppercase tracking-widest text-ink-300">
            model (optional)
            <input
              className="glass-input"
              value={draft.model}
              onChange={(e) => update({ model: e.target.value })}
              placeholder="gpt-4o-mini / claude-haiku-4-5-20251001 / …"
            />
          </label>
          <label className="flex flex-col gap-1 text-[10px] uppercase tracking-widest text-ink-300">
            scope · account
            <select
              className="glass-input"
              value={draft.accountId ?? ''}
              onChange={(e) =>
                update({ accountId: e.target.value || undefined, groupId: undefined })
              }
            >
              <option value="">(any)</option>
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  @{a.handle}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-[10px] uppercase tracking-widest text-ink-300">
            scope · group
            <select
              className="glass-input"
              value={draft.groupId ?? ''}
              disabled={!!draft.accountId}
              onChange={(e) => update({ groupId: e.target.value || undefined })}
            >
              <option value="">(any)</option>
              {groups.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-[10px] uppercase tracking-widest text-ink-300">
            cadence (min, 0 = manual only)
            <input
              type="number"
              min={0}
              className="glass-input"
              value={draft.cadenceMin}
              onChange={(e) => update({ cadenceMin: Number(e.target.value) })}
            />
          </label>
          <label className="flex items-end gap-2 text-xs">
            <input
              type="checkbox"
              checked={draft.enabled}
              onChange={(e) => update({ enabled: e.target.checked })}
            />
            <span>enabled</span>
          </label>
        </div>

        <label className="flex flex-col gap-1 text-[10px] uppercase tracking-widest text-ink-300">
          system prompt
          <textarea
            className="glass-input min-h-[280px] font-mono text-[11px]"
            value={draft.systemPrompt}
            onChange={(e) => update({ systemPrompt: e.target.value })}
          />
        </label>
        <p className="mt-1 text-[11px] text-ink-400">
          The runner appends a JSON context block (active account purpose,
          recent posts, top tags, scheduled queue snapshot, open tabs) below
          your prompt and parses the response against the schema in the
          prompt. Deviations are dropped and logged to <code>/failure-log</code>.
        </p>

        <div className="mt-3 flex justify-end gap-2">
          <button type="button" className="glass-button" onClick={onClose}>
            cancel
          </button>
          <button
            type="button"
            className="glass-button"
            style={{ borderColor: '#41526e', color: 'var(--accent-strong)' }}
            onClick={() => onSave(draft)}
          >
            save
          </button>
        </div>
      </div>
    </div>
  )
}

// ─────────────────────────────────────────────────────────────────────────
// Per-account record exports — one button per (account × kind). Pulls
// straight from the IndexedDB cache, so the operator needs an up-to-
// date pull first (use the profile view's "🔍 cache fully" path). We
// surface the cached count so it's obvious when a category is empty.
// ─────────────────────────────────────────────────────────────────────────

const RECORD_KINDS: { key: RecordExportKind; label: string; emoji: string }[] = [
  { key: 'posts', label: 'posts', emoji: '📝' },
  { key: 'replies', label: 'replies', emoji: '💬' },
  { key: 'reposts', label: 'reposts', emoji: '🔁' },
]

function PerAccountRecordsExport() {
  const accounts = useAccounts((s) => s.accounts)
  const [counts, setCounts] = useState<Record<string, Record<RecordExportKind, number>>>({})
  const [working, setWorking] = useState<string | null>(null)
  const [status, setStatus] = useState<string | null>(null)

  async function refresh() {
    const next: Record<string, Record<RecordExportKind, number>> = {}
    for (const acc of accounts) {
      const h = acc.handle.toLowerCase()
      const postRows = await listAllCached(h, COLLECTIONS.posts)
      let replies = 0
      for (const r of postRows) {
        const reply = (r.value as { reply?: { parent?: { uri?: string } } }).reply
        if (reply?.parent?.uri) replies++
      }
      const repostsTotal = await countCached(h, COLLECTIONS.reposts)
      next[acc.id] = {
        posts: postRows.length - replies,
        replies,
        reposts: repostsTotal,
      }
    }
    setCounts(next)
  }

  async function doExport(
    acc: { id: string; handle: string; did: string },
    kind: RecordExportKind,
  ) {
    const key = `${acc.id}|${kind}`
    setWorking(key)
    setStatus(null)
    try {
      const data = await buildAccountRecordExport({
        handle: acc.handle,
        did: acc.did,
        kind,
      })
      const ts = new Date().toISOString().slice(0, 10).replace(/-/g, '')
      downloadJson(`bluehelm-${acc.handle}-${kind}-${ts}.json`, data)
      setStatus(`✓ @${acc.handle} ${kind}: ${data.count.toLocaleString()} records`)
    } catch (e) {
      setStatus(`✕ ${e instanceof Error ? e.message : String(e)}`)
    } finally {
      setWorking(null)
    }
  }

  return (
    <div className="glass p-4" style={{ borderColor: '#41526e' }}>
      <div className="mb-1 flex items-baseline justify-between gap-2">
        <h2 className="text-base font-bold">📤 per-account records export</h2>
        <button
          type="button"
          className="glass-button text-xs"
          onClick={() => void refresh()}
        >
          refresh counts
        </button>
      </div>
      <p className="text-xs text-ink-300">
        Download the cached records for one account, one kind at a time —
        posts (top-level), replies (`reply.parent` is set), or reposts. The
        cache is the source — run a profile cache pull first if a category
        reads 0. Each download is the raw atproto record values, full
        fidelity.
      </p>
      {accounts.length === 0 ? (
        <p className="mt-3 text-xs text-ink-400">No accounts yet.</p>
      ) : (
        <ul className="mt-3 space-y-2">
          {accounts.map((acc) => {
            const c = counts[acc.id]
            return (
              <li
                key={acc.id}
                className="flex flex-wrap items-center gap-2 rounded-xl border border-white/10 bg-black/20 p-2 text-xs"
              >
                <span className="font-bold">@{acc.handle}</span>
                {RECORD_KINDS.map((k) => {
                  const key = `${acc.id}|${k.key}`
                  const cached = c?.[k.key]
                  return (
                    <button
                      key={k.key}
                      type="button"
                      className="glass-button text-xs"
                      disabled={working === key}
                      onClick={() => void doExport(acc, k.key)}
                      title={
                        cached === undefined
                          ? 'count not loaded — click refresh counts'
                          : `${cached.toLocaleString()} cached`
                      }
                    >
                      {working === key
                        ? '…'
                        : `${k.emoji} ${k.label}${
                            cached === undefined ? '' : ` (${cached.toLocaleString()})`
                          }`}
                    </button>
                  )
                })}
              </li>
            )
          })}
        </ul>
      )}
      {status ? (
        <div
          className={`mt-2 rounded-md border px-2 py-1 text-[11px] ${
            status.startsWith('✓')
              ? 'border-emerald-400/30 bg-emerald-500/10 text-emerald-100'
              : 'border-amber-400/30 bg-amber-500/10 text-amber-100'
          }`}
        >
          {status}
        </div>
      ) : null}
    </div>
  )
}

// ─────────────────────────────────────────────────────────────────────────
// DMs export. NOT cached locally — DMs are sensitive, fetched on demand
// from chat.bsky via the worker proxy (Atproto-Proxy header). The
// operator clicks "fetch" per account; we walk every convo + every
// message, then offer per-convo + combined JSON downloads.
// ─────────────────────────────────────────────────────────────────────────

interface FetchedConvos {
  bundle: ExportedConvosBundle
  /** ChatConvo rows kept around so we can render the per-convo list. */
  convos: ChatConvo[]
}

function DmsExport() {
  const accounts = useAccounts((s) => s.accounts)
  const [fetched, setFetched] = useState<Record<string, FetchedConvos>>({})
  const [working, setWorking] = useState<string | null>(null)
  const [progress, setProgress] = useState<string | null>(null)
  const [status, setStatus] = useState<string | null>(null)

  async function fetchAll(acc: { id: string; did: string; handle: string }) {
    setWorking(acc.id)
    setStatus(null)
    setProgress('listing conversations…')
    try {
      const convos = await listAllConvos(acc.id)
      const exportedConvos: ExportedConvo[] = []
      let totalMessages = 0
      for (let i = 0; i < convos.length; i++) {
        const convo = convos[i]
        setProgress(
          `convo ${i + 1}/${convos.length} — ${otherMembers(convo, acc.did)
            .map((m) => '@' + (m.handle ?? m.did.slice(0, 12)))
            .join(', ') || convo.id}`,
        )
        const messages = await getAllConvoMessages(acc.id, convo.id)
        exportedConvos.push({
          convoId: convo.id,
          members: convo.members ?? [],
          messageCount: messages.length,
          messages,
        })
        totalMessages += messages.length
      }
      const bundle: ExportedConvosBundle = {
        account: { did: acc.did, handle: acc.handle },
        exportedAt: new Date().toISOString(),
        convoCount: convos.length,
        totalMessages,
        convos: exportedConvos,
      }
      setFetched((prev) => ({ ...prev, [acc.id]: { bundle, convos } }))
      setStatus(
        `✓ @${acc.handle} — ${convos.length} convo${
          convos.length === 1 ? '' : 's'
        }, ${totalMessages.toLocaleString()} message${
          totalMessages === 1 ? '' : 's'
        }`,
      )
      setProgress(null)
    } catch (e) {
      setProgress(null)
      setStatus(`✕ ${e instanceof Error ? e.message : String(e)}`)
    } finally {
      setWorking(null)
    }
  }

  function downloadAll(acc: { handle: string }, b: ExportedConvosBundle) {
    const ts = new Date().toISOString().slice(0, 10).replace(/-/g, '')
    downloadJson(`bluehelm-${acc.handle}-dms-all-${ts}.json`, b)
  }

  function downloadOne(
    acc: { did: string; handle: string },
    convo: ChatConvo,
    exported: ExportedConvo,
  ) {
    const slug = convoFilenameSlug(convo, acc.did)
    const ts = new Date().toISOString().slice(0, 10).replace(/-/g, '')
    downloadJson(`bluehelm-${acc.handle}-dm-${slug}-${ts}.json`, exported)
  }

  return (
    <div className="glass p-4" style={{ borderColor: '#41526e' }}>
      <h2 className="mb-1 text-base font-bold">📬 export DMs (JSON)</h2>
      <p className="text-xs text-ink-300">
        Pulls every direct-message conversation for an account from{' '}
        <code className="font-mono">chat.bsky.convo.*</code>, walks every
        message page, and offers a combined download plus one per
        conversation (named for the other participant). Nothing is cached
        locally — each click is a fresh fetch.
      </p>
      {accounts.length === 0 ? (
        <p className="mt-3 text-xs text-ink-400">No accounts yet.</p>
      ) : (
        <ul className="mt-3 space-y-3">
          {accounts.map((acc) => {
            const got = fetched[acc.id]
            return (
              <li
                key={acc.id}
                className="rounded-xl border border-white/10 bg-black/20 p-2 text-xs"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-bold">@{acc.handle}</span>
                  <button
                    type="button"
                    className="glass-button text-xs"
                    disabled={working === acc.id}
                    onClick={() => void fetchAll(acc)}
                    style={{
                      borderColor: '#41526e',
                      color: 'var(--accent-strong)',
                    }}
                  >
                    {working === acc.id ? '…fetching' : got ? '🔄 re-fetch' : '📥 fetch all DMs'}
                  </button>
                  {got ? (
                    <button
                      type="button"
                      className="glass-button text-xs"
                      onClick={() => downloadAll(acc, got.bundle)}
                    >
                      ⬇ all ({got.bundle.convoCount} ·{' '}
                      {got.bundle.totalMessages.toLocaleString()} msgs)
                    </button>
                  ) : null}
                </div>
                {working === acc.id && progress ? (
                  <div className="mt-1 text-[11px] text-ink-400">{progress}</div>
                ) : null}
                {got && got.bundle.convos.length > 0 ? (
                  <ul className="mt-2 max-h-48 space-y-1 overflow-y-auto pr-1">
                    {got.bundle.convos.map((ec, i) => {
                      const convo = got.convos[i]
                      const others = otherMembers(convo, acc.did)
                      const label =
                        others
                          .map(
                            (m) =>
                              '@' +
                              (m.handle ?? m.did.slice(0, 12)) +
                              (m.displayName ? ` (${m.displayName})` : ''),
                          )
                          .join(', ') || convo.id
                      return (
                        <li
                          key={convo.id}
                          className="flex items-center justify-between gap-2 rounded-md border border-white/5 bg-white/5 px-2 py-1"
                        >
                          <span className="truncate" title={label}>
                            {label} —{' '}
                            <span className="text-ink-400">
                              {ec.messageCount.toLocaleString()} msg
                              {ec.messageCount === 1 ? '' : 's'}
                            </span>
                          </span>
                          <button
                            type="button"
                            className="glass-button shrink-0 text-[11px]"
                            onClick={() => downloadOne(acc, convo, ec)}
                          >
                            ⬇ json
                          </button>
                        </li>
                      )
                    })}
                  </ul>
                ) : null}
              </li>
            )
          })}
        </ul>
      )}
      {status ? (
        <div
          className={`mt-2 rounded-md border px-2 py-1 text-[11px] ${
            status.startsWith('✓')
              ? 'border-emerald-400/30 bg-emerald-500/10 text-emerald-100'
              : 'border-amber-400/30 bg-amber-500/10 text-amber-100'
          }`}
        >
          {status}
        </div>
      ) : null}
    </div>
  )
}
