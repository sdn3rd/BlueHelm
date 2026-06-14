interface Props {
  /** Static poster URL (always present). Used as the image source for
   *  non-video tiles and as the &lt;video&gt; poster attr otherwise. */
  src: string
  /** Full-size original — animated GIFs preserve their animation here
   *  while `src` is a static thumbnail. */
  fullsize?: string
  isVideo?: boolean
  /** HLS .m3u8 — native &lt;video&gt; plays this on Safari; Chrome /
   *  Firefox stay on the poster (would need hls.js to play). */
  playlistUrl?: string
}

/**
 * Universal gallery-tile preview: renders an autoplaying muted
 * &lt;video&gt; for video tiles and an &lt;img&gt; pointed at the original
 * fullsize URL (for animation support) otherwise. The wrapping
 * &lt;button&gt; supplies the hover scale + click-into-lightbox behaviour.
 */
export function TilePreview({ src, fullsize, isVideo, playlistUrl }: Props) {
  if (isVideo && playlistUrl) {
    return (
      <video
        src={playlistUrl}
        poster={src}
        autoPlay
        muted
        loop
        playsInline
        preload="metadata"
        className="h-full w-full object-cover transition group-hover:scale-105"
      />
    )
  }
  return (
    <img
      src={fullsize ?? src}
      alt=""
      className="h-full w-full object-cover transition group-hover:scale-105"
      referrerPolicy="no-referrer"
    />
  )
}
