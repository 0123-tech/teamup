import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.caidenkatz.teamup',
  appName: 'TeamUp',
  webDir: 'dist',
  // the web view's own ground while the bundle loads: the app's light paper
  // (index.css --bg), so launch screen to first paint has no white flash
  backgroundColor: '#eef3fb',
  plugins: {
    // While the app is open it's already showing the new message (it polls
    // every 4s in a chat), so a banner on top of it would be noise. Closed or
    // in the background, iOS shows the notification as usual.
    PushNotifications: {
      presentationOptions: [],
    },
    // The keyboard covered the chat composer (and every field near the
    // bottom) because the web view stayed full height under it. 'native'
    // shrinks the web view itself to the space above the keyboard, so every
    // screen's 100dvh layout fits without a per-screen fix.
    Keyboard: {
      resize: 'native',
    },
  },
};

export default config;
