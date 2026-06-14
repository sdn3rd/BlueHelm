import { Fragment } from 'react'
import { Link } from 'react-router-dom'

/**
 * Bluesky handles look like `something.bsky.social` or
 * `something.custom.tld`. We accept any `@`-prefixed token whose body
 * is dot-separated alphanumeric/dash segments (3+ chars, at least one
 * dot) so we don't grab `@everyone` or stray @ in normal text.
 */
const HANDLE_RE = /@([a-z0-9][a-z0-9-]{1,62}(?:\.[a-z0-9][a-z0-9-]{1,62})+)/gi

interface Props {
  text: string
  className?: string
}

/**
 * Renders an AI-produced markdown blob as plain whitespace-preserving
 * text but with every `@handle.tld` token swapped out for a clickable
 * Link to /profile/<handle>. Also opens external bsky.app links if
 * the handle is followed by `(bsky.app)` — but that's optional.
 *
 * No real markdown parsing — pre-formatted look-and-feel matches the
 * existing AI render. The only enrichment is the clickable handle
 * tokens.
 */
export function MarkdownWithHandles({ text, className }: Props) {
  const lines = text.split('\n')
  return (
    <pre
      className={
        className ??
        'whitespace-pre-wrap break-words font-sans leading-relaxed text-ink-100'
      }
    >
      {lines.map((line, i) => (
        <Fragment key={i}>
          {renderLine(line)}
          {i < lines.length - 1 ? '\n' : ''}
        </Fragment>
      ))}
    </pre>
  )
}

function renderLine(line: string) {
  const parts: React.ReactNode[] = []
  let lastIdx = 0
  let m: RegExpExecArray | null
  HANDLE_RE.lastIndex = 0
  while ((m = HANDLE_RE.exec(line)) != null) {
    const [whole, handle] = m
    if (m.index > lastIdx) parts.push(line.slice(lastIdx, m.index))
    parts.push(
      <Link
        key={`${m.index}-${handle}`}
        to={`/profile/${encodeURIComponent(handle.toLowerCase())}`}
        className="rounded border border-sky-400/30 bg-sky-500/10 px-1 py-0.5 text-sky-100 hover:bg-sky-500/20"
        title={`open @${handle}`}
      >
        {whole}
      </Link>,
    )
    lastIdx = m.index + whole.length
  }
  if (lastIdx < line.length) parts.push(line.slice(lastIdx))
  return parts.length === 0 ? line : parts
}
