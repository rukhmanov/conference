import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { AuthModule } from './auth/auth.module';
import { LivekitModule } from './livekit/livekit.module';
import { ChatModule } from './chat/chat.module';
import { MediaModule } from './media/media.module';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    TypeOrmModule.forRootAsync({
      imports: [ConfigModule],
      useFactory: (config: ConfigService) => {
        const rawMax = config.get<string>('DB_POOL_MAX');
        const poolMax =
          rawMax != null && rawMax !== '' ? Number.parseInt(rawMax, 10) : 10;
        return {
          type: 'postgres',
          url: config.get<string>('DATABASE_URL'),
          autoLoadEntities: true,
          synchronize: true,
          // pg: меньше лишних connect при нагрузке; тюнинг через DB_POOL_MAX
          extra: {
            max: Number.isFinite(poolMax)
              ? Math.min(50, Math.max(2, poolMax))
              : 10,
            idleTimeoutMillis: 30_000,
            connectionTimeoutMillis: 15_000,
          },
        };
      },
      inject: [ConfigService],
    }),
    AuthModule,
    LivekitModule,
    ChatModule,
    MediaModule,
  ],
  controllers: [AppController],
  providers: [AppService],
})
export class AppModule {}
