export type PushPlatform = 'ios' | 'android';

export class RegisterPushDeviceDto {
  /** Device token от APNS / FCM */
  token!: string;

  /** По умолчанию ios */
  platform?: PushPlatform;
}
