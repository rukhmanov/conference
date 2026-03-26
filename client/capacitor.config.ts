import type { CapacitorConfig } from '@capacitor/cli';

/** Имя и appId попадают в нативные проекты при `npx cap sync`. Для OAuth на iOS/Android зарегистрируйте URL scheme `dialogium`. */
const config: CapacitorConfig = {
  appId: 'app.dialogium.chat',
  appName: 'Dialogium',
  webDir: 'www',
  plugins: {
    PushNotifications: {
      presentationOptions: ['badge', 'sound', 'alert'],
    },
    Badge: {
      // Не восстанавливать число из UserDefaults при старте — иначе можно перетереть бейдж,
      // выставленный APNs, пока приложение было закрыто. Актуальное значение всё равно
      // приходит с сервера при открытии чатов.
      persist: false,
      autoClear: false,
    },
  },
};

export default config;
