import type { PostEmbedView } from '../components/PostMedia'

/**
 * Bluesky moderation/self-label values that mark a post as adult.
 *
 * On Bluesky `nudity` covers BOTH non-sexual (art / beach pics) AND
 * sexual nudity, and many users only label the latter. `underwear`
 * is suggestive. `graphic-media` is gore. We keep all of them so
 * the gallery's "NSFW" / "adult" view is generous — most adult
 * content on Bluesky isn't formally labelled at all (see
 * ADULT_TAGS for the hashtag-based fallback).
 */
export const ADULT_LABELS: ReadonlySet<string> = new Set([
  'porn',
  'sexual',
  'sexual-content',
  'sexually-explicit',
  'sexual-figurative',
  'adult',
  'nsfw',
  'nudity',
  'underwear',
  'graphic-media',
])

/**
 * Hashtags (case-insensitive, no `#`) that flag a post as adult or
 * adjacent niche-NSFW. Generous list because most Bluesky adult
 * content rides on hashtags rather than formal labels — the goal is a
 * content filter, so these are explicit/adult-content signals, not
 * demographics. Tune to taste in your own deployment.
 */
export const ADULT_TAGS: ReadonlySet<string> = new Set([
  // generic NSFW signal words
  'nsfw',
  '18',
  '18plus',
  '18only',
  'r18',
  'r-18',
  'rule34',
  'r34',
  'lewd',
  'lewds',
  'thirst',
  'thirsty',
  'horny',
  'kinky',
  'kink',
  'fetish',
  'bdsm',
  'adult',
  'porn',
  'sex',
  'sexy',
  'sexual',
  'erotic',
  'erotica',
  // bodies / acts
  'naked',
  'nude',
  'nudes',
  'nudeart',
  'topless',
  'cum',
  'bj',
  'oral',
  'blowjob',
  'anal',
  'breeding',
  'creampie',
  'pussy',
  'cock',
  'dick',
  'tits',
  'titty',
  'titties',
  'boobs',
  'boobies',
  'breasts',
  'ass',
  'thighs',
  'thigh',
  'butt',
  'buttocks',
  'lingerie',
  // labels users self-apply
  'milf',
  'dilf',
  'twink',
  'femboy',
  'futanari',
  'futa',
  'bimbo',
  'sissy',
  // anime / manga niches
  'hentai',
  'ahegao',
  'ecchi',
  'doujin',
  'yaoi',
  'yuri',
  'anime',
  'manga',
  'waifu',
  'husbando',
  'lewdcosplay',
  // explicit umbrella
  'xxx',
  'onlyfans',
  'of',
])

const HASHTAG_RE = /(?:^|\s|[(\[])#([\p{L}\p{N}_-]{2,40})/gu

export interface MediaThumb {
  /** Display URL for a tile (thumb if present, fullsize otherwise). */
  src: string
  /** Image alt text from the embed, when set by the author. */
  alt?: string
  /** True for video poster thumbnails — useful if a caller wants to
   *  badge the tile differently. */
  isVideo?: boolean
  /** Video HLS playlist URL — present when isVideo. Native &lt;video&gt;
   *  on Safari plays this directly; Chrome/Firefox need hls.js. */
  playlistUrl?: string
  /** Original full-size image URL — for animated GIFs the AppView
   *  serves the actual GIF here while `thumb` is a static JPEG. */
  fullsize?: string
}

/**
 * Walk an embed and return EVERY image / video thumbnail / external
 * thumb in it. Multi-image posts (`app.bsky.embed.images` with N
 * entries), recordWithMedia variants, and quote-post nested embeds
 * all fan out into the returned list. Empty array if no media.
 */
export function allImagesOf(embed: PostEmbedView | undefined): MediaThumb[] {
  if (!embed) return []
  const out: MediaThumb[] = []
  walk(embed as Record<string, unknown>, out)
  return out
}

function walk(shape: Record<string, unknown>, out: MediaThumb[]): void {
  // 1. Direct images — multi-image posts often live here.
  const images =
    (shape.images as { thumb?: string; fullsize?: string; alt?: string }[] | undefined) ?? []
  for (const im of images) {
    const src = im.thumb ?? im.fullsize
    if (src) out.push({ src, alt: im.alt, fullsize: im.fullsize })
  }
  // 2. Video poster + playlist URL for in-tile playback.
  const video = shape as { thumbnail?: string; playlist?: string; alt?: string }
  if (typeof video.thumbnail === 'string' && video.thumbnail) {
    out.push({
      src: video.thumbnail,
      alt: video.alt,
      isVideo: true,
      playlistUrl: typeof video.playlist === 'string' ? video.playlist : undefined,
    })
  }
  // 3. External link card thumb. Tenor / Giphy GIFs land here — the
  //    `uri` is the actual animated media URL (.gif / .mp4 / .webm),
  //    `thumb` is a static jpg preview. Expose the playable uri as
  //    `fullsize` so the lightbox can animate it.
  const external = shape.external as
    | { thumb?: string; uri?: string; title?: string }
    | undefined
  if (external?.thumb) {
    const playable =
      typeof external.uri === 'string' && /\.(gif|mp4|webm)(\?|$)/i.test(external.uri)
        ? external.uri
        : undefined
    out.push({ src: external.thumb, alt: external.title, fullsize: playable })
  }
  // 4. recordWithMedia → media branch.
  const media = shape.media as Record<string, unknown> | undefined
  if (media) walk(media, out)
  // 5. Quote-post — recurse into the quoted record's embeds.
  const record = shape.record as
    | {
        embeds?: Record<string, unknown>[]
        embed?: Record<string, unknown>
      }
    | undefined
  if (record) {
    if (Array.isArray(record.embeds)) {
      for (const re of record.embeds) walk(re, out)
    }
    if (record.embed) walk(record.embed, out)
  }
}

/**
 * Convenience: first image only — preserved for callers that just
 * need a representative tile (e.g. a single thumbnail in a list view).
 */
export function firstImageOf(embed: PostEmbedView | undefined): string | null {
  const all = allImagesOf(embed)
  return all.length > 0 ? all[0].src : null
}

/** True when ANY hashtag in `text` matches the adult tag set. Used
 *  by isAdultPost when a post has no formal label but lives in an
 *  adult niche. */
export function hasAdultTag(text: string | undefined | null): boolean {
  if (!text) return false
  const re = new RegExp(HASHTAG_RE.source, 'giu')
  let m: RegExpExecArray | null
  while ((m = re.exec(text)) != null) {
    if (ADULT_TAGS.has(m[1].toLowerCase())) return true
  }
  return false
}

/** True when the post has a moderation label, self-label, OR
 *  adult-adjacent hashtag in its text. Mirrors the activity
 *  classifier so gallery filters match across the app. Bluesky
 *  often doesn't formally label adult content, so the hashtag
 *  fallback catches what labels miss. */
export function isAdultPost(p: {
  record?: {
    labels?: { values?: { val: string }[] }
    text?: string
  }
  labels?: { val: string }[]
  text?: string
}): boolean {
  for (const l of p.labels ?? []) {
    if (ADULT_LABELS.has(l.val)) return true
  }
  for (const v of p.record?.labels?.values ?? []) {
    if (ADULT_LABELS.has(v.val)) return true
  }
  if (hasAdultTag(p.record?.text)) return true
  if (hasAdultTag(p.text)) return true
  return false
}
