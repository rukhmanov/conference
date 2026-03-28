import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthModule } from '../auth/auth.module';
import { MediaModule } from '../media/media.module';
import { PushModule } from '../push/push.module';
import { User } from './entities/user.entity';
import { Friendship } from './entities/friendship.entity';
import { Group } from './entities/group.entity';
import { GroupMember } from './entities/group-member.entity';
import { Conversation } from './entities/conversation.entity';
import { ConversationParticipant } from './entities/conversation-participant.entity';
import { Message } from './entities/message.entity';
import { VideoRoom } from './entities/video-room.entity';
import { ContentReport } from './entities/content-report.entity';
import { ConversationDraft } from './entities/conversation-draft.entity';
import { MessageReaction } from './entities/message-reaction.entity';
import { SavedMessage } from './entities/saved-message.entity';
import { UserService } from './user.service';
import { UsersController } from './users.controller';
import { FriendshipService } from './friendship.service';
import { FriendsController } from './friends.controller';
import { GroupService } from './group.service';
import { GroupsController } from './groups.controller';
import { ConversationService } from './conversation.service';
import { ConversationsController } from './conversations.controller';
import { ConversationDraftService } from './conversation-draft.service';
import { SavedMessageService } from './saved-message.service';
import { SavedMessagesController } from './saved-messages.controller';
import { MessageService } from './message.service';
import { RoomLinkService } from './room-link.service';
import { ChatGateway } from './chat.gateway';
import { ReportService } from './report.service';
import { ReportsController } from './reports.controller';

@Module({
  imports: [
    MediaModule,
    TypeOrmModule.forFeature([
      User,
      Friendship,
      Group,
      GroupMember,
      Conversation,
      ConversationParticipant,
      Message,
      VideoRoom,
      ContentReport,
      ConversationDraft,
      MessageReaction,
      SavedMessage,
    ]),
    AuthModule,
    PushModule,
  ],
  controllers: [
    UsersController,
    ReportsController,
    FriendsController,
    GroupsController,
    ConversationsController,
    SavedMessagesController,
  ],
  providers: [
    ChatGateway,
    ReportService,
    UserService,
    FriendshipService,
    GroupService,
    ConversationService,
    MessageService,
    RoomLinkService,
    ConversationDraftService,
    SavedMessageService,
  ],
  exports: [UserService],
})
export class ChatModule {}
