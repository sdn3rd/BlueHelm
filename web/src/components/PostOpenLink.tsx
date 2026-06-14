import { Link } from 'react-router-dom'

/**
 * Tiny "↗ open thread" link for post-card footers / headers. Builds
 * /post/:handle/:rkey from the post's at-uri + handle. Renders nothing
 * if either is missing.
 */
export function PostOpenLink({
  uri,
  handle,
  className,
}: {
  uri?: string
  handle?: string
  className?: string
}) {
  if (!uri || !handle) return null
  const m = uri.match(/^at:\/\/[^/]+\/[^/]+\/([^/]+)$/)
  if (!m) return null
  const rkey = m[1]
  return (
    <Link
      to={`/post/${encodeURIComponent(handle)}/${rkey}`}
      className={className ?? 'text-[10px] text-ink-300 hover:underline'}
      title="open thread"
    >
      ↗ thread
    </Link>
  )
}
