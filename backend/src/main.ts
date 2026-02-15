import { readFileSync, existsSync } from 'fs';
import { resolve } from 'path';

// Загрузка .env из текущей рабочей директории или из папки backend при запуске из корня
const envPath = resolve(process.cwd(), '.env');
if (existsSync(envPath)) {
  const content = readFileSync(envPath, 'utf-8');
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
