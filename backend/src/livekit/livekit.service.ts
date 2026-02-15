import { Injectable } from '@nestjs/common';
import { AccessToken } from 'livekit-server-sdk';

export interface TokenOptions {
  roomName: string;
  participantIdentity: string;
  participantName?: string;
}

@Injectable()
export class LivekitService {
  private get apiKey(): string {
    return process.env.LIVEKIT_API_KEY || 'devkey';
  }

  private get apiSecret(): string {
    return process.env.LIVEKIT_API_SECRET || 'secret';
  }

  get serverUrl(): string {
    return process.env.LIVEKIT_URL || 'ws://localhost:7880';
  }

  async createToken(options: TokenOptions): Promise<string> {
    const { roomName, participantIdentity, participantName } = options;
    const at = new AccessToken(this.apiKey, this.apiSecret, {
      identity: participantIdentity,
      name: participantName ?? participantIdentity,
    });
    at.addGrant({ roomJoin: true, room: roomName });
    return await at.toJwt();
  }
}
