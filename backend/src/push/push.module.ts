import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthModule } from '../auth/auth.module';
import { PushDevice } from './entities/push-device.entity';
import { ApnsSenderService } from './apns-sender.service';
import { PushService } from './push.service';
import { PushController } from './push.controller';

@Module({
  imports: [TypeOrmModule.forFeature([PushDevice]), AuthModule],
  controllers: [PushController],
  providers: [ApnsSenderService, PushService],
  exports: [PushService],
})
export class PushModule {}
