import { useEffect, type RefObject } from 'react'

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'

/**
 * The control last pressed. Safari doesn't focus a button you click, so
 * `document.activeElement` at open time is just <body>, and "give focus back
 * to what opened this" would have nowhere to go.
 */
let lastPressed: HTMLElement | null = null
if (typeof document !== 'undefined') {
  document.addEventListener(
    'pointerdown',
    (e) => {
      lastPressed = (e.target as Element | null)?.closest<HTMLElement>('button, [role="button"], a[href]') ?? null
    },
    true,
  )
}

/**
 * Keeps keyboard focus inside a modal while it's open, and hands it back to
 * whatever opened it when it closes.
 *
 * Settings had none of this: Tab walked straight out of the sheet into the
 * page behind it (12 of 18 tab stops in the QA audit), and closing left
 * focus nowhere in particular. Focus that lands outside some other way (a
 * click behind the sheet's edge, a script) is pulled back in as well.
 */
export function useFocusTrap(ref: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const root = ref.current
    if (!root) return
    const active = document.activeElement as HTMLElement | null
    const opener = active && active !== document.body ? active : lastPressed
    // a dialog opened from inside this one (Settings → edit profile) is where
    // focus belongs while it's up
    const scope = () => [...root.querySelectorAll<HTMLElement>('[aria-modal="true"]')].pop() ?? root
    const stops = (el: HTMLElement) =>
      [...el.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((x) => x.getClientRects().length > 0)
    if (!root.contains(document.activeElement)) stops(root)[0]?.focus()

    // Every Tab is moved by hand, to the next stop in the dialog's own order.
    // Letting the engine move it and only catching the ends works in Chrome,
    // but Safari's Tab skips buttons by default and from its last stop leaves
    // the page entirely, for the browser's own toolbar.
    let backwards = false
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Tab') return
      backwards = e.shiftKey
      const list = stops(scope())
      if (list.length === 0) return
      e.preventDefault()
      const at = list.indexOf(document.activeElement as HTMLElement)
      const next = at === -1 ? (e.shiftKey ? list.length - 1 : 0) : (at + (e.shiftKey ? -1 : 1) + list.length) % list.length
      list[next].focus()
    }
    const onFocusIn = (e: FocusEvent) => {
      const s = scope()
      if (s.contains(e.target as Node)) return
      const list = stops(s)
      ;(backwards ? list[list.length - 1] : list[0])?.focus()
    }
    document.addEventListener('keydown', onKey)
    document.addEventListener('focusin', onFocusIn)
    return () => {
      document.removeEventListener('keydown', onKey)
      document.removeEventListener('focusin', onFocusIn)
      // back to the control that opened it, if it's still on the page
      if (opener && document.contains(opener)) opener.focus()
    }
  }, [ref])
}
