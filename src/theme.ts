import { useSyncExternalStore } from 'react'

/**
 * Light or dark. Dark is MyCourt's arena look applied to the whole app
 * (src/theme-court.css, everything scoped under html[data-theme='dark']).
 *
 * Until someone chooses, it follows the device's own setting, the way iOS
 * apps do. Once they choose — in Settings, or on the last step of profile
 * setup — that choice wins on this device. Per device on purpose, like the
 * profile nudge: a phone in dark mode and a laptop in light mode is normal.
 */
export type Theme = 'light' | 'dark'

const KEY = 'teamup.theme'
const media = () => window.matchMedia?.('(prefers-color-scheme: dark)')
const listeners = new Set<() => void>()

function stored(): Theme | null {
  try {
    const v = window.localStorage.getItem(KEY)
    return v === 'light' || v === 'dark' ? v : null
  } catch {
    return null
  }
}

export function currentTheme(): Theme {
  return stored() ?? (media()?.matches ? 'dark' : 'light')
}

function paint() {
  const theme = currentTheme()
  document.documentElement.dataset.theme = theme
  document
    .querySelector('meta[name="theme-color"]')
    ?.setAttribute('content', theme === 'dark' ? '#05070f' : '#eef3fb')
  listeners.forEach((fn) => fn())
}

export function setTheme(theme: Theme) {
  try {
    window.localStorage.setItem(KEY, theme)
  } catch {
    /* private mode: it lasts until reload */
  }
  paint()
}

/** call once before the first render so the page never flashes the other look */
export function initTheme() {
  paint()
  // while nobody has chosen, keep following the device
  media()?.addEventListener?.('change', () => {
    if (!stored()) paint()
  })
}

/**
 * The theme as React state. A shared store rather than useState, because
 * Settings and profile setup can be open at once (setup opens over Settings)
 * and both show the choice.
 */
export function useTheme(): [Theme, (t: Theme) => void] {
  const theme = useSyncExternalStore(
    (fn) => {
      listeners.add(fn)
      return () => listeners.delete(fn)
    },
    currentTheme,
  )
  return [theme, setTheme]
}
