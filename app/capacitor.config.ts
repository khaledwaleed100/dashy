import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'dev.laptopdashboard.app',
  appName: 'Rabtix',
  webDir: 'dist/app/browser',
  loggingBehavior: 'none', // debug builds would log every plugin call, and the alerts one carries the pairing code
  plugins: { SystemBars: { insetsHandling: 'css' } },
  server: { cleartext: true, androidScheme: 'http' },
};
export default config;
