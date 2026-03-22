import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthModule } from '../auth/auth.module';
import { Message } from '../chat/entities/message.entity';
import { ConversationParticipant } from '../chat/entities/conversation-participant.entity';
import { Conversation } from '../chat/entities/conversation.entity';
import { Friendship } from '../chat/entities/friendship.entity';
import { StorageService } from './storage.service';
import { MediaService } from './media.service';
import { MediaController } from './media.controller';
import { ChunkedUploadStore } from './chunked-upload.store';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      Message,
      ConversationParticipant,
      Conversation,
      Friendship,
    ]),
    AuthModule,
  ],
  controllers: [MediaController],
  providers: [StorageService, MediaService, ChunkedUploadStore],
  exports: [StorageService],
})
export class MediaModule {}
