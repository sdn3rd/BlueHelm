import type { Config } from 'tailwindcss'

export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        ink: {
          50:  '#f4f7fb',
          100: '#dbe4f0',
          200: '#9fb3cc',
          300: '#6e83a3',
          400: '#4a5e80',
          500: '#324562',
          800: '#0c1326',
          900: '#070d1c',
          950: '#050817',
        },
        // ── Brand (BlueHelm Brand sheet) ──
        // Two-tone wordmark: "Blue" in ink-100, "Helm" in signal cyan.
        signal: '#38bdf8', // signal-cyan — reserved for text / brand / active block
        helm: '#38bdf8',
        // ── §9.3 surface value-steps (zones are fills, not outlined boxes) ──
        surface: {
          app: '#04060f',     // app / feed / workspace floor
          bar: '#0c1730',     // command bar
          helm: '#102341',    // helm block / profiles body
          inset: '#0a1426',   // search inset / fields
          tool: '#0a1830',    // tool / overlay bodies
          sel: '#41526e',     // selection blue-grey
        },
        // ── kind chips (media type) ──
        kind: {
          txt: '#38bdf8',
          img: '#d946ef',
          vid: '#f59e0b',
        },
        // ── status / signal blocks ──
        status: {
          ok: '#34d399',
          warn: '#fbbf24',
          err: '#fb7185',
        },
      },
    },
  },
  plugins: [],
} satisfies Config
