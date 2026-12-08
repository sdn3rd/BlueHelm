/**
 * Render the embed of a Bluesky feed post. Handles:
 *   - app.bsky.embed.images (1–4 thumbnails, click to open full)
 *   - app.bsky.embed.video (HTML <video> element with the playlist URL)
 *   - app.bsky.embed.external (link card)
 *   - app.bsky.embed.record (quoted post)
 *   - app.bsky.embed.recordWithMedia (above two combined)
 *
 * The shape we receive is the AppView "view" form, not the raw record, so
 * URLs are pre-resolved (post.embed.images[].thumb / fullsize).
 */
import { HlsVideo } from './HlsVideo'

export interface PostEmbedView {
  $type?: string
  // images
  images?: Array<{
    thumb?: string
    fullsize?: string
    alt?: string
    aspectRatio?: { width: number; height: number }
  }>
  // video (AppView gives a playlist + thumbnail)
  playlist?: string
  thumbnail?: string
  alt?: string
  aspectRatio?: { width: number; height: number }
  // external link card
  external?: {
    uri?: string
    title?: string
    description?: string
    thumb?: string
  }
  // quoted post
  record?: {
    $type?: string
    uri?: string
    cid?: string
    author?: { did?: string; handle?: string; displayName?: string; avatar?: string }
    value?: { text?: string }
    record?: { text?: string }
    embeds?: PostEmbedView[]
  }
  // recordWithMedia: media key holds the inner media embed
  media?: PostEmbedView
}

export function PostMedia({ embed }: { embed?: PostEmbedView }) {
  if (!embed) return null
  const t = embed.$type ?? ''

  if (t.endsWith('embed.images#view') || (Array.isArray(embed.images) && embed.images.length)) {
    const imgs = embed.images ?? []
    return <ImageGrid images={imgs} />
  }

  if (t.endsWith('embed.video#view') || embed.playlist) {
    return <VideoBlock embed={embed} />
  }

  if (t.endsWith('embed.external#view') && embed.external) {
    return <ExternalCard ext={embed.external} />
  }

  if (t.endsWith('embed.record#view') && embed.record) {
    return <QuotedPost rec={embed.record} />
  }

  if (t.endsWith('embed.recordWithMedia#view')) {
    const inner = embed.record
    return (
      <div className="space-y-1.5">
        {embed.media ? <PostMedia embed={embed.media} /> : null}
        {inner ? <QuotedPost rec={inner} /> : null}
      </div>
    )
  }

  return null
}

function ImageGrid({
  images,
}: {
  images: NonNullable<PostEmbedView['images']>
}) {
  if (images.length === 0) return null
  const cols =
    images.length === 1
      ? 'grid-cols-1'
      : images.length === 2
        ? 'grid-cols-2'
        : images.length === 3
          ? 'grid-cols-3'
          : 'grid-cols-2'
  return (
    <div className={`mt-1.5 grid gap-1 ${cols}`}>
      {images.map((im, i) => (
        <a
          key={i}
          href={im.fullsize ?? im.thumb}
          target="_blank"
          rel="noreferrer"
          className="block overflow-hidden rounded-xl border border-white/10 bg-black/40"
          title={im.alt ?? ''}
        >
          <img
            src={im.thumb ?? im.fullsize}
            alt={im.alt ?? ''}
            className="h-full w-full object-cover"
            referrerPolicy="no-referrer"
            loading="lazy"
          />
        </a>
      ))}
    </div>
  )
}

function VideoBlock({ embed }: { embed: PostEmbedView }) {
  // Bluesky AppView returns an HLS playlist (.m3u8). Native <video> on
  // Safari plays it directly; Chrome needs hls.js. For MVP we lean on
  // browser support + show the thumbnail with a "open on bsky.app" hint
  // when playback isn't available.
  return (
    <div className="mt-1.5 overflow-hidden rounded-xl border border-white/10 bg-black/60">
      {embed.playlist ? (
        <HlsVideo
          src={embed.playlist}
          poster={embed.thumbnail}
          controls
          autoPlay={false}
          muted={false}
          loop={false}
          preload="none"
          className="max-h-[480px] w-full"
        />
      ) : embed.thumbnail ? (
        <img
          src={embed.thumbnail}
          alt={embed.alt ?? ''}
          className="max-h-[480px] w-full object-cover"
          referrerPolicy="no-referrer"
        />
      ) : null}
    </div>
  )
}

function ExternalCard({
  ext,
}: {
  ext: NonNullable<PostEmbedView['external']>
}) {
  return (
    <a
      href={ext.uri}
      target="_blank"
      rel="noreferrer"
      className="mt-1.5 flex items-stretch gap-2 overflow-hidden rounded-xl border border-white/10 bg-white/5 hover:bg-white/10"
    >
      {ext.thumb ? (
        <img
          src={ext.thumb}
          alt=""
          className="h-20 w-20 shrink-0 object-cover"
          referrerPolicy="no-referrer"
        />
      ) : null}
      <div className="min-w-0 flex-1 p-2">
        <div className="truncate text-xs font-semibold text-white">
          {ext.title ?? ext.uri}
        </div>
        {ext.description ? (
          <div className="line-clamp-2 text-[11px] text-ink-300">{ext.description}</div>
        ) : null}
        <div className="mt-0.5 truncate text-[10px] text-ink-500">{ext.uri}</div>
      </div>
    </a>
  )
}

function QuotedPost({ rec }: { rec: NonNullable<PostEmbedView['record']> }) {
  const text = rec.value?.text ?? rec.record?.text ?? ''
  return (
    <div className="mt-1.5 rounded-xl border border-white/10 bg-black/30 p-2 text-xs">
      <div className="mb-1 flex items-center gap-1.5 text-[11px]">
        {rec.author?.avatar ? (
          <img
            src={rec.author.avatar}
            alt=""
            className="h-4 w-4 rounded-md object-cover"
            referrerPolicy="no-referrer"
          />
        ) : null}
        <span className="font-semibold text-white">
          {rec.author?.displayName ?? '@' + (rec.author?.handle ?? '?')}
        </span>
        <span className="text-ink-400">@{rec.author?.handle}</span>
      </div>
      <p className="whitespace-pre-wrap text-ink-100">{text}</p>
      {rec.embeds?.[0] ? <PostMedia embed={rec.embeds[0]} /> : null}
    </div>
  )
}
