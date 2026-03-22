import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { LivekitController } from './livekit.controller';
import { LivekitService } from './livekit.service';
import { VideoRoom } from '../chat/entities/video-room.entity';
import { ConversationParticipant } from '../chat/entities/conversation-participant.entity';
import { User } from '../chat/entities/user.entity';

@Module({
  imports: [
    JwtModule.registerAsync({
      imports: [ConfigModule],
      useFactory: (config: ConfigService) => {
        const secret = config.get<string>('JWT_SECRET');
        if (!secret) {
          throw new Error(
            'JWT_SECRET is not set. Create backend/.env on the server with JWT_SECRET=... (see DEPLOY.md)',
          );
        }
        return { secret };
      },
      inject: [ConfigService],
    }),
    TypeOrmModule.forFeature([VideoRoom, ConversationParticipant, User]),
  ],
  controllers: [LivekitController],
  providers: [LivekitService],
  exports: [LivekitService],
})
export class LivekitModule {}
