import type { CapacitorConfig } from '@capacitor/cli';

/** Имя и appId попадают в нативные проекты при `npx cap sync`. Для OAuth на iOS/Android зарегистрируйте URL scheme `dialogium`. */
const config: CapacitorConfig = {
  appId: 'app.dialogium.chat',
  appName: 'Dialogium',
  webDir: 'www'
};

export default config;
