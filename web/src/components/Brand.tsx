/**
 * BlueHelm brand marks — the ship's-wheel helm + the two-tone wordmark.
 * Single source of truth so every surface (shell, login, empty states,
 * splash) uses the same logo. Mirrors brand/bluehelm-mark.svg.
 */

export function HelmMark({
  size = 22,
  color = '#38bdf8',
  className = '',
}: {
  size?: number
  color?: string
  className?: string
}) {
  return (
    <svg
      viewBox="0 0 100 100"
      width={size}
      height={size}
      role="img"
      aria-label="BlueHelm"
      className={className}
    >
      <g fill="none" stroke={color} strokeWidth="3" strokeLinecap="round">
        <line x1="50" y1="40" x2="50" y2="20" />
        <line x1="57.07" y1="42.93" x2="71.21" y2="28.79" />
        <line x1="60" y1="50" x2="80" y2="50" />
        <line x1="57.07" y1="57.07" x2="71.21" y2="71.21" />
        <line x1="50" y1="60" x2="50" y2="80" />
        <line x1="42.93" y1="57.07" x2="28.79" y2="71.21" />
        <line x1="40" y1="50" x2="20" y2="50" />
        <line x1="42.93" y1="42.93" x2="28.79" y2="28.79" />
        <line x1="50" y1="17" x2="50" y2="9" />
        <line x1="73.33" y1="26.67" x2="78.99" y2="21.01" />
        <line x1="83" y1="50" x2="91" y2="50" />
        <line x1="73.33" y1="73.33" x2="78.99" y2="78.99" />
        <line x1="50" y1="83" x2="50" y2="91" />
        <line x1="26.67" y1="73.33" x2="21.01" y2="78.99" />
        <line x1="17" y1="50" x2="9" y2="50" />
        <line x1="26.67" y1="26.67" x2="21.01" y2="21.01" />
      </g>
      {[
        [50, 6],
        [81.11, 18.89],
        [94, 50],
        [81.11, 81.11],
        [50, 94],
        [18.89, 81.11],
        [6, 50],
        [18.89, 18.89],
      ].map(([cx, cy]) => (
        <circle key={`${cx}-${cy}`} cx={cx} cy={cy} r="3.1" fill={color} />
      ))}
      <circle cx="50" cy="50" r="31.5" fill="none" stroke={color} strokeWidth="3.5" />
      <circle cx="50" cy="50" r="10" fill="#04060f" />
      <circle cx="50" cy="50" r="4" fill={color} />
    </svg>
  )
}

/** Two-tone wordmark — "Blue" in ink-100, "Helm" in signal cyan. */
export function Wordmark({ className = '' }: { className?: string }) {
  return (
    <span
      className={`font-extrabold tracking-tight ${className}`}
      aria-label="BlueHelm"
    >
      <span className="text-ink-100">Blue</span>
      <span className="text-signal">Helm</span>
    </span>
  )
}

/** Lockup — mark + wordmark, the standard brand unit. */
export function BrandLockup({
  size = 22,
  className = '',
}: {
  size?: number
  className?: string
}) {
  return (
    <span className={`inline-flex items-center gap-1.5 ${className}`}>
      <HelmMark size={size} />
      <Wordmark className="text-sm" />
    </span>
  )
}
