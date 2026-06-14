import { useEffect, useState } from 'react'

/**
 * True on phone-width / portrait viewports. Drives the separate MobileShell
 * so the desktop layout is never touched. Default breakpoint 767px (Tailwind
 * `md` boundary).
 */
export function useIsMobile(maxWidth = 767): boolean {
  const query = `(max-width: ${maxWidth}px)`
  const [mobile, setMobile] = useState(
    () => typeof window !== 'undefined' && window.matchMedia(query).matches,
  )
  useEffect(() => {
    const mql = window.matchMedia(query)
    const onChange = () => setMobile(mql.matches)
    onChange()
    mql.addEventListener('change', onChange)
    return () => mql.removeEventListener('change', onChange)
  }, [query])
  return mobile
}
