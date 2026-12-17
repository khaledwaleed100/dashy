import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'dev.laptopdashboard.app',
  appName: 'Laptop Dashboard',
  webDir: 'dist/app/browser',
  server: { cleartext: true, androidScheme: 'http' },
};
export default config;
