import Intents
import UIKit
import UserNotifications

/// Аватар в уведомлении: по умолчанию стиль Communication (через `INSendMessageIntent` — круг слева, как в «Сообщениях»).
/// `avatarLayout` = `attachment` в payload — только крупное медиа-вложение (как раньше).
class NotificationService: UNNotificationServiceExtension {
    var contentHandler: ((UNNotificationContent) -> Void)?
    var bestAttemptContent: UNMutableNotificationContent?

    override func didReceive(
        _ request: UNNotificationRequest,
        withContentHandler contentHandler: @escaping (UNNotificationContent) -> Void,
    ) {
        self.contentHandler = contentHandler
        guard let best = request.content.mutableCopy() as? UNMutableNotificationContent else {
            contentHandler(request.content)
            return
        }
        bestAttemptContent = best

        guard let urlString = best.userInfo["senderAvatarUrl"] as? String,
              let url = URL(string: urlString),
              url.scheme?.lowercased() == "https"
        else {
            contentHandler(best)
            return
        }

        let forceAttachment = (best.userInfo["avatarLayout"] as? String)?.lowercased() == "attachment"

        downloadToTempFile(url: url) { [weak self] fileURL in
            guard let self, let best = self.bestAttemptContent else {
                contentHandler(request.content)
                return
            }
            guard let fileURL else {
                contentHandler(best)
                return
            }

            if !forceAttachment,
               #available(iOSApplicationExtension 15.0, *),
               let conversationId = best.userInfo["conversationId"] as? String,
               let senderId = best.userInfo["senderId"] as? String,
               !conversationId.isEmpty, !senderId.isEmpty,
               let data = try? Data(contentsOf: fileURL) {
                let inImage = INImage(imageData: data)
                let handle = INPersonHandle(value: senderId, type: .unknown)
                let sender = INPerson(
                    personHandle: handle,
                    nameComponents: nil,
                    displayName: best.title,
                    image: inImage,
                    contactIdentifier: nil,
                    customIdentifier: senderId,
                    isMe: false,
                )
                let intent = INSendMessageIntent(
                    recipients: nil,
                    outgoingMessageType: .outgoingMessageText,
                    content: best.body,
                    speakableGroupName: nil,
                    conversationIdentifier: conversationId,
                    serviceName: "Dialogium",
                    sender: sender,
                    attachments: nil,
                )
                do {
                    let updated = try best.updating(from: intent)
                    try? FileManager.default.removeItem(at: fileURL)
                    contentHandler(updated)
                } catch {
                    if let attachment = Self.makeAttachment(at: fileURL) {
                        best.attachments = [attachment]
                    }
                    try? FileManager.default.removeItem(at: fileURL)
                    contentHandler(best)
                }
                return
            }

            if let attachment = Self.makeAttachment(at: fileURL) {
                best.attachments = [attachment]
            }
            try? FileManager.default.removeItem(at: fileURL)
            contentHandler(best)
        }
    }

    override func serviceExtensionTimeWillExpire() {
        if let contentHandler, let bestAttemptContent {
            contentHandler(bestAttemptContent)
        }
    }

    private func downloadToTempFile(
        url: URL,
        completion: @escaping (URL?) -> Void,
    ) {
        let task = URLSession.shared.downloadTask(with: url) { localURL, response, error in
            guard let localURL, error == nil else {
                completion(nil)
                return
            }
            guard let ext = Self.fileExtension(response: response, url: url) else {
                completion(nil)
                return
            }
            let dest = URL(fileURLWithPath: NSTemporaryDirectory())
                .appendingPathComponent(UUID().uuidString + ext)
            do {
                try FileManager.default.moveItem(at: localURL, to: dest)
                completion(dest)
            } catch {
                completion(nil)
            }
        }
        task.resume()
    }

    private static func makeAttachment(at fileURL: URL) -> UNNotificationAttachment? {
        try? UNNotificationAttachment(identifier: "avatar", url: fileURL, options: nil)
    }

    private static func fileExtension(response: URLResponse?, url: URL) -> String? {
        let mime = (response?.mimeType ?? "").lowercased()
        if mime.contains("png") { return ".png" }
        if mime.contains("jpeg") || mime.contains("jpg") { return ".jpg" }
        if mime.contains("gif") { return ".gif" }
        let path = url.path.lowercased()
        if path.hasSuffix(".png") { return ".png" }
        if path.hasSuffix(".jpg") || path.hasSuffix(".jpeg") { return ".jpg" }
        if path.hasSuffix(".gif") { return ".gif" }
        return nil
    }
}
