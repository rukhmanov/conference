import { readFileSync, existsSync } from 'fs';
import { resolve } from 'path';

function loadEnv(filePath: string): void {
  if (!existsSync(filePath)) return;
  const content = readFileSync(filePath, 'utf-8');
  for (const line of content.split('\n')) {
    const trimmed = line.trim();
    if (trimmed && !trimmed.startsWith('#')) {
      const eq = trimmed.indexOf('=');
      if (eq > 0) {
        const key = trimmed.slice(0, eq).trim();
        const value = trimmed
          .slice(eq + 1)
          .trim()
          .replace(/^["']|["']$/g, '');
        if (!(key in process.env)) process.env[key] = value;
      }
    }
  }
}

// Каталог backend (при node dist/main.js из backend/ — __dirname = .../dist, родитель = backend)
const backendDir = resolve(__dirname, '..');
loadEnv(resolve(backendDir, '.env'));
loadEnv(resolve(process.cwd(), '.env'));
loadEnv(resolve(process.cwd(), 'backend', '.env'));

import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { IoAdapter } from '@nestjs/platform-socket.io';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  app.setGlobalPrefix('api');
  app.useWebSocketAdapter(new IoAdapter(app));
  const corsOrigins = process.env.CORS_ORIGINS?.split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const origin = corsOrigins?.length
    ? corsOrigins
    : [
        'https://parsefal.ru',
        'http://localhost:4200',
        'http://localhost:4201',
        'http://localhost:8080',
        'http://localhost:8100',
        'http://localhost:8100',
        'http://127.0.0.1:4200',
        'http://127.0.0.1:4201',
        'http://127.0.0.1:8100',
        'http://127.0.0.1:8100',
        // Capacitor / Ionic WebView (iOS чаще capacitor://, Android — http://localhost)
        'capacitor://localhost',
        'ionic://localhost',
        'http://localhost',
      ];
  app.enableCors({
    origin,
    methods: 'GET,HEAD,PUT,PATCH,POST,DELETE,OPTIONS',
    credentials: true,
  });
  const port = process.env.PORT ?? 3000;
  await app.listen(port);
}
bootstrap();
