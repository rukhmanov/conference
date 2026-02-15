import { readFileSync, existsSync } from 'fs';
import { resolve } from 'path';

function loadEnv(path: string): void {
  if (!existsSync(path)) return;
  const content = readFileSync(path, 'utf-8');
  for (const line of content.split('\n')) {
    const trimmed = line.trim();
    if (trimmed && !trimmed.startsWith('#')) {
      const eq = trimmed.indexOf('=');
      if (eq > 0) {
        const key = trimmed.slice(0, eq).trim();
        const value = trimmed.slice(eq + 1).trim().replace(/^["']|["']$/g, '');
        if (!(key in process.env)) process.env[key] = value;
      }
    }
  }
}

// Сначала cwd, затем backend/ (если запуск из корня монорепозитория)
loadEnv(resolve(process.cwd(), '.env'));
loadEnv(resolve(process.cwd(), 'backend', '.env'));

import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  app.setGlobalPrefix('api');
  app.enableCors({ origin: true }); // в проде указать конкретный origin
  const port = process.env.PORT ?? 3000;
  await app.listen(port);
  console.log(`Chat backend: http://localhost:${port}/api`);
}
bootstrap();
