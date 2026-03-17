declare module 'capacitor-voice-recorder' {
  export const VoiceRecorder: {
    hasAudioRecordingPermission: () => Promise<boolean>;
    requestAudioRecordingPermission: () => Promise<boolean>;
    startRecording: () => Promise<void>;
    stopRecording: () => Promise<any>;
  };
}

