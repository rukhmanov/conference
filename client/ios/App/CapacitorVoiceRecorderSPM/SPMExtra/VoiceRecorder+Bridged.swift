import Capacitor

/// Регистрация методов для Capacitor 6+ без ObjC `VoiceRecorderPlugin.m` (нужно для SPM).
extension VoiceRecorder: CAPBridgedPlugin {
    public var identifier: String { "VoiceRecorder" }
    public var jsName: String { "VoiceRecorder" }
    public var pluginMethods: [CAPPluginMethod] {
        [
            CAPPluginMethod(name: "canDeviceVoiceRecord", returnType: CAPPluginReturnPromise),
            CAPPluginMethod(name: "requestAudioRecordingPermission", returnType: CAPPluginReturnPromise),
            CAPPluginMethod(name: "hasAudioRecordingPermission", returnType: CAPPluginReturnPromise),
            CAPPluginMethod(name: "startRecording", returnType: CAPPluginReturnPromise),
            CAPPluginMethod(name: "stopRecording", returnType: CAPPluginReturnPromise),
            CAPPluginMethod(name: "pauseRecording", returnType: CAPPluginReturnPromise),
            CAPPluginMethod(name: "resumeRecording", returnType: CAPPluginReturnPromise),
            CAPPluginMethod(name: "getCurrentStatus", returnType: CAPPluginReturnPromise),
        ]
    }
}
