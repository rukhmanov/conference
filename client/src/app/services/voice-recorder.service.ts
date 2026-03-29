import { Injectable } from '@angular/core';
import { Haptics, ImpactStyle } from '@capacitor/haptics';
import { Capacitor } from '@capacitor/core';

export type VoiceMime = 'audio/webm' | 'audio/ogg' | 'audio/mp4' | 'audio/aac' | 'audio/m4a';

export interface VoiceRecordResult {
  blob: Blob;
  mimeType: VoiceMime | string;
  durationMs: number;
}

@Injectable({ providedIn: 'root' })
export class VoiceRecorderService {
  private stream: MediaStream | null = null;
  private recorder: MediaRecorder | null = null;
  private chunks: BlobPart[] = [];
  private startAt = 0;

  private levelCtx: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private levelData: Uint8Array<ArrayBuffer> | null = null;
  private levelRaf: number | null = null;
  private onLevel: ((level01: number) => void) | null = null;

  get isNative(): boolean {
    return Capacitor.isNativePlatform();
  }

  private hapticRecord(kind: 'start' | 'stop' | 'cancel'): void {
    if (!Capacitor.isNativePlatform()) return;
    const style =
      kind === 'cancel' ? ImpactStyle.Heavy : ImpactStyle.Light;
    void Haptics.impact({ style });
  }

  /**
   * Начать запись.
   * - web: MediaRecorder
   * - native: plugin capacitor-voice-recorder (если установлен), иначе fallback на web (в WebView может работать не везде)
   */
  async start(onLevel?: (level01: number) => void): Promise<void> {
    this.stopLevel();
    this.onLevel = onLevel ?? null;
    this.chunks = [];
    this.startAt = Date.now();
    this.hapticRecord('start');

    // Native path (optional plugin)
    if (this.isNative) {
      const plugin = await this.tryGetNativePlugin();
      if (plugin) {
        try {
          await plugin.requestAudioRecordingPermission?.();
        } catch {
          // ignore
        }
        const perm = await plugin.hasAudioRecordingPermission?.();
        if (perm === false) {
          await plugin.requestAudioRecordingPermission?.();
        }
        await plugin.startRecording();
        return;
      }
      // else: fallback to MediaRecorder below
    }

    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    this.stream = stream;

    const mime = this.pickWebMime();
    const recorder = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
    this.recorder = recorder;
    recorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) this.chunks.push(ev.data);
    };
    recorder.start(100);
    this.startLevel(stream);
  }

  /** Остановить запись и вернуть blob + duration. */
  async stop(): Promise<VoiceRecordResult> {
    const durationMs = Math.max(0, Date.now() - this.startAt);

    if (this.isNative) {
      const plugin = await this.tryGetNativePlugin();
      if (plugin) {
        const res = await plugin.stopRecording();
        // res.value is base64 (most plugin versions) or filePath; normalize to blob
        const blob = await this.nativeResultToBlob(res);
        this.hapticRecord('stop');
        return { blob, mimeType: (blob.type as VoiceMime) || 'audio/m4a', durationMs };
      }
    }

    const recorder = this.recorder;
    if (!recorder) {
      throw new Error('Recorder not started');
    }

    const blob = await new Promise<Blob>((resolve, reject) => {
      try {
        recorder.onstop = () => resolve(new Blob(this.chunks, { type: recorder.mimeType || 'audio/webm' }));
        recorder.onerror = () => reject(new Error('Recording failed'));
        recorder.stop();
      } catch (e) {
        reject(e instanceof Error ? e : new Error('Recording failed'));
      }
    });

    this.cleanupWeb();
    this.hapticRecord('stop');
    return { blob, mimeType: (blob.type as VoiceMime) || 'audio/webm', durationMs };
  }

  /** Отмена записи (без результата). */
  async cancel(): Promise<void> {
    if (this.isNative) {
      const plugin = await this.tryGetNativePlugin();
      if (plugin) {
        try {
          await plugin.stopRecording();
        } catch {
          // ignore
        }
        this.hapticRecord('cancel');
        return;
      }
    }

    try {
      this.recorder?.stop();
    } catch {
      // ignore
    }
    this.cleanupWeb();
    this.hapticRecord('cancel');
  }

  private cleanupWeb(): void {
    this.stopLevel();
    this.recorder = null;
    const s = this.stream;
    this.stream = null;
    this.chunks = [];
    if (s) {
      for (const t of s.getTracks()) t.stop();
    }
  }

  private pickWebMime(): string | null {
    const cands = [
      'audio/webm;codecs=opus',
      'audio/webm',
      'audio/ogg;codecs=opus',
      'audio/ogg',
    ];
    for (const c of cands) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      if (typeof (window as any).MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported?.(c)) return c;
    }
    return null;
  }

  private startLevel(stream: MediaStream): void {
    if (!this.onLevel) return;
    try {
      const ctx = new AudioContext();
      const src = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 512;
      src.connect(analyser);
      const data = new Uint8Array(analyser.frequencyBinCount) as unknown as Uint8Array<ArrayBuffer>;
      this.levelCtx = ctx;
      this.analyser = analyser;
      this.levelData = data;

      const tick = () => {
        if (!this.analyser || !this.levelData) return;
        this.analyser.getByteTimeDomainData(this.levelData);
        let sum = 0;
        for (let i = 0; i < this.levelData.length; i++) {
          const v = (this.levelData[i] - 128) / 128;
          sum += v * v;
        }
        const rms = Math.sqrt(sum / this.levelData.length);
        const level01 = Math.max(0, Math.min(1, rms * 2.2));
        this.onLevel?.(level01);
        this.levelRaf = requestAnimationFrame(tick);
      };
      this.levelRaf = requestAnimationFrame(tick);
    } catch {
      // ignore
    }
  }

  private stopLevel(): void {
    if (this.levelRaf != null) cancelAnimationFrame(this.levelRaf);
    this.levelRaf = null;
    this.analyser = null;
    this.levelData = null;
    const ctx = this.levelCtx;
    this.levelCtx = null;
    if (ctx) void ctx.close().catch(() => {});
    this.onLevel = null;
  }

  private async tryGetNativePlugin(): Promise<any | null> {
    try {
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const mod = await import('capacitor-voice-recorder');
      return (mod as any)?.VoiceRecorder ?? null;
    } catch {
      return null;
    }
  }

  private async nativeResultToBlob(res: any): Promise<Blob> {
    // Common shapes:
    // - { value: 'BASE64...', mimeType?: 'audio/m4a' }
    // - { value: { recordDataBase64: '...', mimeType: 'audio/m4a' } }
    const v = res?.value;
    const recordDataBase64 = typeof v === 'string' ? v : v?.recordDataBase64;
    const mimeType = v?.mimeType ?? res?.mimeType ?? 'audio/m4a';
    if (!recordDataBase64) {
      throw new Error('Native recorder returned no data');
    }
    const bytes = this.base64ToBytes(recordDataBase64);
    // Создаём новый Uint8Array на чистом ArrayBuffer, чтобы BlobPart типизировался без SharedArrayBuffer.
    const out = new Uint8Array(bytes.length);
    out.set(bytes);
    return new Blob([out], { type: mimeType });
  }

  private base64ToBytes(b64: string): Uint8Array {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
}

