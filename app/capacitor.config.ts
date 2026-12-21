import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'dev.laptopdashboard.app',
  appName: 'Dashy',
  webDir: 'dist/app/browser',
  plugins: { SystemBars: { insetsHandling: 'css' } },
  server: { cleartext: true, androidScheme: 'http' },
};
export default config;
