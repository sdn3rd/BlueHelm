import { useEffect, useRef, useState } from 'react'
import clsx from 'clsx'
import {
  putMedia,
  upsertScheduledAction,
  type ScheduledActionRow,
  type ScheduledMediaRow,
} from '../cache/db'
import { activeAccount } from '../store/accounts'
import { compressImageToFit } from '../api/imageCompress'
import { callAgent } from '../api/aiCall'
import { useAiSettings, DEFAULT_ALT_PROMPT, type AiAgent } from '../store/aiSettings'
import { useAiFeed, aiFeedAgentId } from '../store/aiFeed'

function newId(prefix = ''): string {
  const r =
    crypto.randomUUID
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`
  return prefix + r
}

const MAX_TEXT = 300
const MAX_IMAGES = 4

interface MediaDraft {
  id: string
  blob: Blob
  url: string
  mime: string
  alt: string
  width?: number
  height?: number
  /** Seconds. Video only. */
  duration?: number
  /** First-frame data URL extracted client-side so the tile can show
   *  a poster before playback. Video only. */
  posterUrl?: string
  isVideo: boolean
  /** Set when we re-encoded an oversize image at attach-time —
   *  surfaces as a small "X → Y MB" hint on the tile. */
  originalSize?: number
}

export interface ComposeProps {
  open: boolean
  onClose: () => void
  /** Set when this is a reply — the immediate parent's URI / cid. */
  replyParentUri?: string
  replyParentCid?: string
  /** The thread root (defaults to the parent's reply.root.uri or to parent
   *  itself if parent has no root). */
  replyRootUri?: string
  replyRootCid?: string
  /** Optional preview text of the parent post. */
  replyParentText?: string
  /** Optional handle for the "replying to @x" line. */
  replyParentAuthorHandle?: string
  /** Default scheduled time (ms). Defaults to now+10min. */
  defaultRunAt?: number
  onScheduled?: (row: ScheduledActionRow) => void
}

/**
 * Compose modal for new posts and replies. Persists media as Blob in the
 * scheduled_media IndexedDB table — the runner pulls each blob, calls
 * com.atproto.repo.uploadBlob to push it to the user's PDS, and then
 * writes the post record with the resulting blob refs in the embed.
 */
export function ComposeDialog({
  open,
  onClose,
  replyParentUri,
  replyParentCid,
  replyRootUri,
  replyRootCid,
  replyParentText,
  replyParentAuthorHandle,
  defaultRunAt,
  onScheduled,
}: ComposeProps) {
  const [text, setText] = useState('')
  const [media, setMedia] = useState<MediaDraft[]>([])
  const [whenIso, setWhenIso] = useState(() => {
    const d = new Date(defaultRunAt ?? Date.now() + 10 * 60_000)
    d.setSeconds(0, 0)
    return d.toISOString().slice(0, 16)
  })
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [altEditing, setAltEditing] = useState<string | null>(null)
  // Ids of images whose alt text the vision model is currently writing.
  const [altBusy, setAltBusy] = useState<Set<string>>(new Set())
  const [showAltPrompt, setShowAltPrompt] = useState(false)
  const [dragging, setDragging] = useState(false)

  const agents = useAiSettings((s) => s.agents)
  const altPrompt = useAiSettings((s) => s.altPrompt)
  const setAltPrompt = useAiSettings((s) => s.setAltPrompt)
  const selectedProvider = useAiFeed((s) => s.selectedProvider)
  // Prefer the AI-feed provider the operator already keyed; otherwise any
  // agent that has an API key. null ⇒ no key, so auto-alt stays manual.
  const altAgent: AiAgent | null =
    agents.find((a) => a.id === aiFeedAgentId(selectedProvider) && a.apiKey.trim()) ??
    agents.find((a) => a.apiKey.trim()) ??
    null
  const dragDepth = useRef(0)
  const fileRef = useRef<HTMLInputElement>(null)
  // Live "now" ticker so the schedule input has a visible point of
  // reference. Local timezone — Intl picks up the browser zone.
  const [nowMs, setNowMs] = useState(() => Date.now())
  useEffect(() => {
    if (!open) return
    const id = setInterval(() => setNowMs(Date.now()), 30_000)
    return () => clearInterval(id)
  }, [open])

  useEffect(() => {
    return () => {
      // Revoke any blob URLs we created so we don't leak.
      for (const m of media) URL.revokeObjectURL(m.url)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  if (!open) return null

  const isReply = !!replyParentUri
  const graphemeOver = text.length > MAX_TEXT

  async function addFiles(files: FileList | null) {
    if (!files) return
    setErr(null)
    const next: MediaDraft[] = []
    for (const f of Array.from(files)) {
      const isVideo = f.type.startsWith('video/')
      const isImage = f.type.startsWith('image/')
      if (!isVideo && !isImage) continue
      if (isImage) {
        // Bsky PDS rejects images >1 MB outright. Re-encode to JPEG +
        // downscale before persisting so the runner doesn't fail with
        // "InvalidRequest" hours later.
        let compressedBlob: Blob = f
        let width: number | undefined
        let height: number | undefined
        let recompressed = false
        let originalSize = f.size
        try {
          const r = await compressImageToFit(f)
          compressedBlob = r.blob
          width = r.width
          height = r.height
          recompressed = r.recompressed
          originalSize = r.originalSize
        } catch (e) {
          setErr(e instanceof Error ? e.message : String(e))
          continue
        }
        const url = URL.createObjectURL(compressedBlob)
        // If compress didn't return dims (fast path on already-small
        // jpeg/png), fall back to plain image probe.
        if (!width || !height) {
          try {
            const dim = await imageDims(url)
            width = dim.width
            height = dim.height
          } catch {
            /* ignore */
          }
        }
        next.push({
          id: newId('m_'),
          blob: compressedBlob,
          url,
          // Always image/jpeg after compression — when we passed
          // through, mime is already jpeg or png.
          mime: recompressed ? 'image/jpeg' : f.type,
          alt: '',
          isVideo: false,
          width,
          height,
          originalSize: recompressed ? originalSize : undefined,
        })
        continue
      }
      // Video path.
      const url = URL.createObjectURL(f)
      const draft: MediaDraft = {
        id: newId('m_'),
        blob: f,
        url,
        mime: f.type,
        alt: '',
        isVideo,
      }
      if (isVideo) {
        try {
          const probe = await videoProbe(url)
          draft.width = probe.width
          draft.height = probe.height
          draft.duration = probe.duration
          draft.posterUrl = probe.posterUrl
        } catch {
          /* ignore — tile renders without poster/duration */
        }
      }
      next.push(draft)
    }
    setMedia((m) => {
      const combined = [...m, ...next]
      // Bsky allows up to 4 images in one post; videos always solo.
      const hasVideo = combined.some((x) => x.isVideo)
      if (hasVideo) return combined.filter((x) => x.isVideo).slice(0, 1)
      return combined.slice(0, MAX_IMAGES)
    })
    // Auto-write alt text for freshly-attached images that have none, using
    // the saved AI key. Best-effort and silent when no key is configured;
    // the ✨ button covers the manual path. (No-op if the draft got sliced
    // off by the 4-image cap — setMedia just won't find the id.)
    if (altAgent) {
      for (const d of next) {
        if (!d.isVideo && !d.alt) {
          void genAlt({ id: d.id, blob: d.blob, mime: d.mime })
        }
      }
    }
  }

  function removeMedia(id: string) {
    setMedia((m) => {
      const target = m.find((x) => x.id === id)
      if (target) URL.revokeObjectURL(target.url)
      return m.filter((x) => x.id !== id)
    })
  }

  /**
   * Ask the configured vision model to write alt text for one image and
   * drop it into that media draft. Used both automatically on attach (for
   * images with no alt) and from the ✨ button. Takes the blob/mime
   * directly so it works on freshly-added drafts before state settles.
   */
  async function genAlt(target: { id: string; blob: Blob; mime: string }) {
    if (!altAgent) {
      setErr('add an AI key in the AI panel to auto-write alt text')
      return
    }
    setAltBusy((s) => new Set(s).add(target.id))
    try {
      const dataUrl = await blobToDataUrl(target.blob)
      const out = await callAgent(
        altAgent,
        altPrompt.trim() || DEFAULT_ALT_PROMPT,
        'Write alt text for the attached image.',
        [{ url: dataUrl, mime: target.mime }],
      )
      const alt = out.trim().replace(/^["'“”]+|["'“”]+$/g, '').slice(0, 2000)
      if (alt) {
        setMedia((arr) =>
          arr.map((x) => (x.id === target.id ? { ...x, alt } : x)),
        )
      }
    } catch (e) {
      setErr(`alt-text failed: ${e instanceof Error ? e.message : String(e)}`)
    } finally {
      setAltBusy((s) => {
        const n = new Set(s)
        n.delete(target.id)
        return n
      })
    }
  }

  async function enqueue(when: number) {
    const acc = activeAccount()
    if (!acc) {
      setErr('no active account')
      return
    }
    if (!text.trim() && media.length === 0) {
      setErr('say something or attach media')
      return
    }
    if (graphemeOver) {
      setErr(`text must be ≤ ${MAX_TEXT} characters`)
      return
    }
    setBusy(true)
    setErr(null)
    try {
      const ts = Date.now()
      const mediaIds: string[] = []
      for (const m of media) {
        const row: ScheduledMediaRow = {
          id: m.id,
          accountDid: acc.did,
          mime: m.mime,
          alt: m.alt || undefined,
          aspectRatio:
            m.width && m.height ? { width: m.width, height: m.height } : undefined,
          blob: m.blob,
          size: m.blob.size,
          createdAt: ts,
        }
        await putMedia(row)
        mediaIds.push(m.id)
      }

      const action: ScheduledActionRow = {
        id: newId('a_'),
        accountDid: acc.did,
        kind: isReply ? 'reply' : 'post',
        subject: replyParentUri ?? '',
        subjectCid: replyParentCid ?? null,
        text: text.trim(),
        replyParentUri,
        replyParentCid,
        replyRootUri: isReply ? (replyRootUri ?? replyParentUri) : undefined,
        replyRootCid: isReply ? (replyRootCid ?? replyParentCid ?? null) ?? undefined : undefined,
        mediaIds: mediaIds.length > 0 ? mediaIds : undefined,
        runAt: when,
        label: isReply
          ? `reply to @${replyParentAuthorHandle ?? '?'}`
          : 'compose',
        status: 'pending',
        createdAt: ts,
        updatedAt: ts,
      }
      await upsertScheduledAction(action)
      onScheduled?.(action)
      onClose()
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  function handlePaste(e: React.ClipboardEvent<HTMLDivElement>) {
    const dt = e.clipboardData
    if (!dt) return
    // Only intercept when the clipboard actually carries image/video
    // files — plain text paste in the textarea must still work.
    let hasMedia = false
    for (const f of Array.from(dt.files)) {
      if (f.type.startsWith('image/') || f.type.startsWith('video/')) {
        hasMedia = true
        break
      }
    }
    if (!hasMedia) return
    e.preventDefault()
    void addFiles(dt.files)
  }

  function handleDragEnter(e: React.DragEvent<HTMLDivElement>) {
    if (!e.dataTransfer.types.includes('Files')) return
    e.preventDefault()
    dragDepth.current += 1
    setDragging(true)
  }
  function handleDragOver(e: React.DragEvent<HTMLDivElement>) {
    if (!e.dataTransfer.types.includes('Files')) return
    // Required so the subsequent drop event fires.
    e.preventDefault()
    e.dataTransfer.dropEffect = 'copy'
  }
  function handleDragLeave(e: React.DragEvent<HTMLDivElement>) {
    if (!e.dataTransfer.types.includes('Files')) return
    dragDepth.current = Math.max(0, dragDepth.current - 1)
    if (dragDepth.current === 0) setDragging(false)
  }
  function handleDrop(e: React.DragEvent<HTMLDivElement>) {
    if (!e.dataTransfer.types.includes('Files')) return
    e.preventDefault()
    dragDepth.current = 0
    setDragging(false)
    void addFiles(e.dataTransfer.files)
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
      <div
        className="glass relative max-h-[90vh] w-full max-w-xl overflow-y-auto p-4 text-sm"
        onPaste={handlePaste}
        onDragEnter={handleDragEnter}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
      >
        {dragging ? (
          <div className="pointer-events-none absolute inset-0 z-40 flex items-center justify-center rounded-xl border-2 border-dashed border-[#41526e] bg-black/70 text-sm font-bold text-white">
            drop image or video here
          </div>
        ) : null}
        <h3 className="mb-2 text-base font-bold">
          {isReply
            ? `Replying to @${replyParentAuthorHandle ?? '?'}`
            : 'New post'}
        </h3>

        {isReply && replyParentText ? (
          <div className="mb-3 rounded-xl border border-white/10 bg-white/5 p-2 text-[12px] text-ink-200">
            <div className="mb-1 text-[10px] uppercase tracking-widest text-ink-500">
              parent
            </div>
            <p className="line-clamp-4 whitespace-pre-wrap">{replyParentText}</p>
          </div>
        ) : null}

        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={isReply ? 'reply…' : 'what are you thinking?'}
          className="glass-input min-h-[120px] resize-y"
        />
        <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px]">
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            className="glass-button text-xs"
            title="attach up to 4 images (≤1 MB each after auto-compress) or one video — paste (⌘V) or drag-and-drop also work"
          >
            + attach
          </button>
          {media.some((m) => !m.isVideo) ? (
            <button
              type="button"
              onClick={() =>
                media
                  .filter((m) => !m.isVideo && !altBusy.has(m.id))
                  .forEach((m) =>
                    void genAlt({ id: m.id, blob: m.blob, mime: m.mime }),
                  )
              }
              className="glass-button text-xs disabled:cursor-not-allowed disabled:opacity-40"
              style={{ color: 'var(--accent-strong)' }}
              disabled={!altAgent || altBusy.size > 0}
              title={
                altAgent
                  ? `rewrite alt text for every image with ${altAgent.provider}`
                  : 'add an AI key in the AI panel to enable'
              }
            >
              {altBusy.size > 0 ? '✨ writing alt…' : '✨ alt all'}
            </button>
          ) : null}
          <button
            type="button"
            onClick={() => setShowAltPrompt((v) => !v)}
            className="glass-button text-xs"
            title="customise the prompt sent to the AI when it writes alt text"
          >
            alt prompt {showAltPrompt ? '▴' : '▾'}
          </button>
          <span className="text-[10px] text-ink-500">or paste / drop a file</span>
          <span className={clsx('ml-auto', graphemeOver ? 'text-rose-300' : 'text-ink-400')}>
            {text.length} / {MAX_TEXT}
          </span>
        </div>
        {showAltPrompt ? (
          <div className="mt-2 rounded-xl border border-white/10 bg-black/30 p-2">
            <div className="mb-1 flex items-center justify-between">
              <span className="text-[10px] uppercase tracking-widest text-ink-400">
                alt-text prompt {altAgent ? `· ${altAgent.provider}` : '· no key set'}
              </span>
              <button
                type="button"
                className="glass-button text-[10px]"
                onClick={() => setAltPrompt(DEFAULT_ALT_PROMPT)}
              >
                reset to default
              </button>
            </div>
            <textarea
              value={altPrompt}
              onChange={(e) => setAltPrompt(e.target.value)}
              className="glass-input min-h-[80px] resize-y text-[11px]"
              placeholder={DEFAULT_ALT_PROMPT}
            />
            <p className="mt-1 text-[10px] text-ink-500">
              sent as the system prompt to the vision model. images with no
              alt text are auto-described on attach.
            </p>
          </div>
        ) : null}
        <input
          ref={fileRef}
          type="file"
          multiple
          accept="image/*,video/*"
          className="hidden"
          onChange={(e) => {
            void addFiles(e.target.files)
            if (fileRef.current) fileRef.current.value = ''
          }}
        />

        {media.length > 0 ? (
          <div
            className={clsx(
              'mt-2 grid gap-1 overflow-hidden rounded-xl border border-white/10 bg-black/40 p-1',
              media.length === 1 && 'grid-cols-1',
              media.length === 2 && 'grid-cols-2',
              media.length === 3 && 'grid-cols-2 grid-rows-2',
              media.length === 4 && 'grid-cols-2 grid-rows-2',
            )}
          >
            {media.map((m, idx) => {
              // Bsky's 3-image layout: the first tile spans both rows on
              // the left, the other two stack on the right.
              const wideFirst =
                media.length === 3 && idx === 0 ? 'row-span-2' : ''
              // Single-image / video tiles honour the source aspect
              // ratio (capped) instead of being force-cropped.
              const naturalAspect =
                media.length === 1 && m.width && m.height
                  ? { aspectRatio: `${m.width} / ${m.height}` }
                  : undefined
              return (
                <div
                  key={m.id}
                  className={clsx(
                    'group relative overflow-hidden rounded-md bg-black/60',
                    wideFirst,
                    media.length > 1 && 'aspect-square',
                  )}
                  style={naturalAspect}
                >
                  {m.isVideo ? (
                    <video
                      src={m.url}
                      poster={m.posterUrl}
                      preload="metadata"
                      controls
                      playsInline
                      className="h-full w-full bg-black object-contain"
                    />
                  ) : (
                    <img
                      src={m.url}
                      alt={m.alt}
                      className={clsx(
                        'h-full w-full',
                        media.length === 1 ? 'object-contain' : 'object-cover',
                      )}
                    />
                  )}
                  {/* Top-right: remove button */}
                  <button
                    type="button"
                    onClick={() => {
                      if (altEditing === m.id) setAltEditing(null)
                      removeMedia(m.id)
                    }}
                    className="absolute right-1 top-1 z-10 rounded-full border border-white/15 bg-black/70 px-2 py-0.5 text-[11px] text-white opacity-80 hover:opacity-100"
                    title="remove this attachment"
                  >
                    ✕
                  </button>
                  {/* Top-left: alt-text pill (images only — bsky doesn't
                      support video alt). */}
                  {!m.isVideo ? (
                    <button
                      type="button"
                      onClick={() =>
                        setAltEditing((cur) => (cur === m.id ? null : m.id))
                      }
                      className={clsx(
                        'absolute left-1 top-1 z-10 rounded-full border px-2 py-0.5 text-[10px] font-bold',
                        altBusy.has(m.id)
                          ? 'border-white/20 bg-black/70 text-[color:var(--accent-strong)]'
                          : m.alt
                            ? 'border-emerald-400/40 bg-emerald-500/80 text-white'
                            : 'border-white/20 bg-black/70 text-white/90 hover:bg-black/85',
                      )}
                      title={m.alt ? 'edit alt text' : 'add alt text — important for accessibility'}
                    >
                      {altBusy.has(m.id) ? 'ALT ✨…' : m.alt ? 'ALT ✓' : '+ ALT'}
                    </button>
                  ) : null}
                  {/* Bottom badges: size · dims/duration · mime */}
                  <div className="pointer-events-none absolute inset-x-1 bottom-1 z-10 flex flex-wrap items-center justify-between gap-1 text-[9px] text-white/90">
                    <span
                      className="rounded-full bg-black/70 px-1.5 py-0.5"
                      title={
                        m.originalSize
                          ? `compressed from ${fmtBytes(m.originalSize)} so bsky accepts the upload (1 MB per-image cap)`
                          : undefined
                      }
                    >
                      {m.originalSize ? (
                        <>
                          <span className="text-ink-300 line-through">
                            {fmtBytes(m.originalSize)}
                          </span>{' '}
                          → {fmtBytes(m.blob.size)}
                        </>
                      ) : (
                        fmtBytes(m.blob.size)
                      )}
                    </span>
                    <span className="rounded-full bg-black/70 px-1.5 py-0.5">
                      {m.isVideo
                        ? `${fmtDuration(m.duration ?? 0)}${
                            m.width && m.height ? ` · ${m.width}×${m.height}` : ''
                          }`
                        : m.width && m.height
                          ? `${m.width}×${m.height}`
                          : '?'}
                    </span>
                    <span className="rounded-full bg-black/70 px-1.5 py-0.5 uppercase">
                      {mimeSubtype(m.mime)}
                    </span>
                  </div>
                  {/* Alt-text editor overlay */}
                  {altEditing === m.id && !m.isVideo ? (
                    <div
                      className="absolute inset-0 z-20 flex flex-col gap-1 bg-black/85 p-2"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <span className="text-[10px] uppercase tracking-widest text-ink-300">
                        alt text — describe the image
                      </span>
                      <textarea
                        autoFocus
                        value={m.alt}
                        onChange={(e) =>
                          setMedia((arr) =>
                            arr.map((x) =>
                              x.id === m.id ? { ...x, alt: e.target.value } : x,
                            ),
                          )
                        }
                        className="glass-input flex-1 resize-none text-[11px]"
                        placeholder="e.g. close-up of a black cat asleep on a red blanket"
                      />
                      <div className="flex items-center justify-end gap-1">
                        <button
                          type="button"
                          className="glass-button mr-auto text-[10px] disabled:cursor-not-allowed disabled:opacity-40"
                          style={{ color: 'var(--accent-strong)' }}
                          disabled={!altAgent || altBusy.has(m.id)}
                          onClick={() =>
                            void genAlt({ id: m.id, blob: m.blob, mime: m.mime })
                          }
                          title={
                            altAgent
                              ? `write alt text with ${altAgent.provider}`
                              : 'add an AI key in the AI panel to enable'
                          }
                        >
                          {altBusy.has(m.id) ? '✨ writing…' : '✨ generate'}
                        </button>
                        <button
                          type="button"
                          className="glass-button text-[10px]"
                          onClick={() => setAltEditing(null)}
                        >
                          done
                        </button>
                      </div>
                    </div>
                  ) : null}
                </div>
              )
            })}
          </div>
        ) : null}

        <label className="mt-3 flex flex-col gap-1 text-xs uppercase tracking-widest text-ink-300">
          schedule for
          <input
            type="datetime-local"
            className="glass-input"
            value={whenIso}
            onChange={(e) => setWhenIso(e.target.value)}
          />
          {(() => {
            const tz = Intl.DateTimeFormat().resolvedOptions().timeZone
            const nowLabel = new Date(nowMs).toLocaleString(undefined, {
              year: 'numeric',
              month: '2-digit',
              day: '2-digit',
              hour: '2-digit',
              minute: '2-digit',
              hour12: false,
            })
            const t = new Date(whenIso).getTime()
            const deltaMin = Number.isFinite(t) ? Math.round((t - nowMs) / 60_000) : null
            const deltaLabel =
              deltaMin == null
                ? ''
                : deltaMin < 0
                  ? ` · ${Math.abs(deltaMin)} min in the past`
                  : deltaMin === 0
                    ? ' · right now'
                    : deltaMin < 60
                      ? ` · in ${deltaMin} min`
                      : deltaMin < 60 * 24
                        ? ` · in ${Math.floor(deltaMin / 60)}h ${deltaMin % 60}m`
                        : ` · in ${Math.floor(deltaMin / 1440)}d ${Math.floor((deltaMin % 1440) / 60)}h`
            return (
              <span className="mt-0.5 normal-case tracking-normal text-[10px] text-ink-400">
                now: {nowLabel} ({tz}){deltaLabel}
              </span>
            )
          })()}
        </label>

        {err ? (
          <div className="mt-2 rounded-xl border border-rose-400/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-100">
            {err}
          </div>
        ) : null}

        <div className="mt-3 flex flex-wrap gap-2">
          <button
            type="button"
            className="glass-button"
            onClick={() => enqueue(Date.now())}
            disabled={busy}
          >
            do it now
          </button>
          <button
            type="button"
            className="glass-button"
            onClick={() => {
              const t = new Date(whenIso).getTime()
              if (Number.isNaN(t)) {
                setErr('invalid date/time')
                return
              }
              enqueue(t)
            }}
            disabled={busy}
            style={{
              borderColor: '#41526e',
              color: 'var(--accent-strong)',
            }}
          >
            schedule
          </button>
          <button type="button" className="glass-button" onClick={onClose} disabled={busy}>
            cancel
          </button>
        </div>
      </div>
    </div>
  )
}

/** Read a blob as a `data:…;base64,…` URL so it can be inlined into a
 *  vision model request (Anthropic base64-source / OpenAI image_url /
 *  Gemini fetches the data URL). */
function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((res, rej) => {
    const r = new FileReader()
    r.onload = () => res(String(r.result ?? ''))
    r.onerror = () => rej(r.error)
    r.readAsDataURL(blob)
  })
}

function imageDims(url: string): Promise<{ width: number; height: number }> {
  return new Promise((res, rej) => {
    const img = new Image()
    img.onload = () => res({ width: img.naturalWidth, height: img.naturalHeight })
    img.onerror = rej
    img.src = url
  })
}

/** Pull width / height / duration from a video blob URL and capture
 *  the first frame as a JPEG data URL so the compose tile can show a
 *  poster before the operator hits play. Source is a local blob so
 *  there's no cross-origin canvas-taint problem. */
function videoProbe(
  url: string,
): Promise<{ width: number; height: number; duration: number; posterUrl: string }> {
  return new Promise((resolve, reject) => {
    const v = document.createElement('video')
    v.preload = 'metadata'
    v.muted = true
    v.playsInline = true
    v.src = url
    v.onloadedmetadata = () => {
      // Seek a hair past 0 so the decoder commits to a real frame.
      v.currentTime = Math.min(0.1, (v.duration || 0) / 2)
    }
    v.onseeked = () => {
      try {
        const canvas = document.createElement('canvas')
        canvas.width = v.videoWidth
        canvas.height = v.videoHeight
        const ctx = canvas.getContext('2d')
        if (!ctx) {
          resolve({
            width: v.videoWidth,
            height: v.videoHeight,
            duration: v.duration,
            posterUrl: '',
          })
          return
        }
        ctx.drawImage(v, 0, 0, v.videoWidth, v.videoHeight)
        const posterUrl = canvas.toDataURL('image/jpeg', 0.7)
        resolve({
          width: v.videoWidth,
          height: v.videoHeight,
          duration: v.duration,
          posterUrl,
        })
      } catch (e) {
        reject(e)
      }
    }
    v.onerror = () => reject(new Error('video probe failed'))
  })
}

function fmtBytes(n: number): string {
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`
  return `${(n / (1024 * 1024)).toFixed(1)} MB`
}

function fmtDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return '0:00'
  const m = Math.floor(seconds / 60)
  const s = Math.floor(seconds % 60)
  return `${m}:${s.toString().padStart(2, '0')}`
}

function mimeSubtype(mime: string): string {
  const slash = mime.indexOf('/')
  return slash >= 0 ? mime.slice(slash + 1) : mime
}
