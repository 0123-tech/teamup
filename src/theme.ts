import { useSyncExternalStore } from 'react'

/**
 * Light or dark. Dark is MyCourt's arena look applied to the whole app
 * (src/theme-court.css, everything scoped under html[data-theme='dark']).
 *
 * Light is the default for everyone, whatever the device is set to. Dark is
 * opt-in — in Settings, or on the last step of profile setup — and the
 * choice is kept per device, like the profile nudge.
 */
export type Theme = 'light' | 'dark'

const KEY = 'teamup.theme'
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
  return stored() ?? 'light'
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
