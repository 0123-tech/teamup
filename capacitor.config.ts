import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.caidenkatz.teamup',
  appName: 'TeamUp',
  webDir: 'dist',
  plugins: {
    // While the app is open it's already showing the new message (it polls
    // every 4s in a chat), so a banner on top of it would be noise. Closed or
    // in the background, iOS shows the notification as usual.
    PushNotifications: {
      presentationOptions: [],
    },
  },
};

export default config;
