/**
 * Native gzip helpers built on the Compression Streams API
 * (CompressionStream / DecompressionStream — Chrome 80+, Safari 16.4+,
 * Firefox 113+). Used to shrink the heavy IndexedDB cache payloads
 * (hydrated posts, large records) before they're persisted and inflate
 * them on read.
 *
 * Everything degrades to "store the value raw":
 *   - when the API is unavailable, or
 *   - when the payload is too small for gzip's ~20-byte framing to pay
 *     off, or
 *   - when the gzipped form somehow isn't smaller than the raw JSON.
 * So the cache is never LARGER than the uncompressed baseline, and old
 * rows written before this existed keep working untouched.
 */

const HAS_CS =
  typeof CompressionStream !== 'undefined' &&
  typeof DecompressionStream !== 'undefined'

/** Don't bother compressing payloads below this JSON size — the gzip
 *  header/footer makes it a net loss on tiny records (e.g. a bare like). */
const MIN_BYTES = 512

async function deflate(text: string): Promise<Uint8Array> {
  const stream = new Blob([text])
    .stream()
    .pipeThrough(new CompressionStream('gzip'))
  return new Uint8Array(await new Response(stream).arrayBuffer())
}

/**
 * Compress a JSON-serialisable value to gzipped bytes, but ONLY when it
 * actually helps. Returns null (→ caller stores the raw value) when the
 * API is missing, the payload is small, or the result isn't smaller.
 */
export async function maybeGzipJson(value: unknown): Promise<Uint8Array | null> {
  if (!HAS_CS) return null
  let text: string
  try {
    text = JSON.stringify(value)
  } catch {
    return null
  }
  if (!text || text.length < MIN_BYTES) return null
  try {
    const bytes = await deflate(text)
    // text.length is the UTF-16 code-unit count; for the ASCII-heavy
    // JSON we cache it tracks byte size closely enough to gate on.
    return bytes.byteLength < text.length ? bytes : null
  } catch {
    return null
  }
}

/** Inflate gzipped bytes (from maybeGzipJson) back to the original value. */
export async function gunzipJson<T>(bytes: Uint8Array): Promise<T> {
  const stream = new Blob([bytes as BlobPart])
    .stream()
    .pipeThrough(new DecompressionStream('gzip'))
  const text = await new Response(stream).text()
  return JSON.parse(text) as T
}
