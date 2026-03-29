// swift-tools-version: 5.9
// Обертка SPM для capacitor-voice-recorder: только Swift + мост CAPBridgedPlugin (без .m).
// Исходники плагина — symlink `Plugin` → client/node_modules/.../ios/Plugin
import PackageDescription

let package = Package(
    name: "CapacitorVoiceRecorder",
    platforms: [.iOS(.v15)],
    products: [
        .library(
            name: "CapacitorVoiceRecorder",
            targets: ["VoiceRecorderPlugin"])
    ],
    dependencies: [
        .package(url: "https://github.com/ionic-team/capacitor-swift-pm.git", exact: "8.3.0")
    ],
    targets: [
        .target(
            name: "VoiceRecorderPlugin",
            dependencies: [
                .product(name: "Capacitor", package: "capacitor-swift-pm"),
                .product(name: "Cordova", package: "capacitor-swift-pm")
            ],
            path: ".",
            sources: [
                "Plugin/CurrentRecordingStatus.swift",
                "Plugin/CustomMediaRecorder.swift",
                "Plugin/Messages.swift",
                "Plugin/RecordData.swift",
                "Plugin/RecordOptions.swift",
                "Plugin/ResponseGenerator.swift",
                "Plugin/VoiceRecorder.swift",
                "SPMExtra/VoiceRecorder+Bridged.swift",
            ]
        )
    ]
)
