import { Capacitor } from '@capacitor/core'
import { PushNotifications } from '@capacitor/push-notifications'
import { forgetPushToken, savePushToken } from './api/client'

/**
 * Push notifications on the phone. The server half is api/_lib/push.ts.
 *
 * Native only: in a browser `isNativePlatform()` is false and all of this is
 * a no-op, which is also why nothing here needs a web fallback. The web app
 * keeps polling while it's open, the same as before.
 *
 * Asked once the student is signed in and in the app, never on the sign-in
 * screen: iOS shows the permission prompt exactly once, and a prompt before
 * the app has shown them anything is the one most people refuse.
 */

/** where a notification tap goes; mirrors PushLink on the server */
export type PushLink = { kind: 'chat'; threadId: string } | { kind: 'myCourt'; teamId: string } | { kind: 'home' }

let token: string | null = null
let started = false

export function startPush(onOpen: (link: PushLink) => void): () => void {
  if (!Capacitor.isNativePlatform() || started) return () => {}
  started = true
  const handles = [
    PushNotifications.addListener('registration', (t) => {
      token = t.value
      savePushToken(t.value).catch((err: unknown) => console.error('[push] token not saved', err))
    }),
    PushNotifications.addListener('registrationError', (err) => console.error('[push] registration failed', err)),
    PushNotifications.addListener('pushNotificationActionPerformed', (action) => {
      const link = (action.notification.data as { link?: PushLink } | undefined)?.link
      if (link) onOpen(link)
    }),
  ]
  void (async () => {
    let perm = await PushNotifications.checkPermissions()
    if (perm.receive === 'prompt' || perm.receive === 'prompt-with-rationale') {
      perm = await PushNotifications.requestPermissions()
    }
    // also on every launch after a yes: the token can change (a restore
    // onto a new phone), and the server moves it to whoever is signed in
    if (perm.receive === 'granted') await PushNotifications.register()
  })().catch((err: unknown) => console.error('[push] setup failed', err))

  return () => {
    started = false
    for (const h of handles) void h.then((x) => x.remove())
  }
}

/**
 * Before signing out: stop this device getting the account's notifications.
 * Awaited, but never allowed to block the sign-out itself.
 */
export async function stopPushForThisDevice(): Promise<void> {
  if (!token) return
  await forgetPushToken(token).catch(() => {})
  token = null
}
