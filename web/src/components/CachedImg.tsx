import { useCachedImage } from '../api/mediaCache'

interface Props {
  /** CDN image URL to display and cache locally. */
  url: string | undefined
  alt?: string
  className?: string
  /** Owning post URI, for cache association. */
  postUri?: string
  loading?: 'lazy' | 'eager'
}

/**
 * <img> that caches its bytes in IndexedDB (via the worker proxy) so the
 * picture survives the source post being deleted. Use this wherever images
 * are rendered in a list/map, where the useCachedImage hook can't be called
 * directly.
 */
export function CachedImg({ url, alt, className, postUri, loading = 'lazy' }: Props) {
  const src = useCachedImage(url, postUri)
  if (!src) return null
  return (
    <img
      src={src}
      alt={alt ?? ''}
      className={className}
      referrerPolicy="no-referrer"
      loading={loading}
    />
  )
}
