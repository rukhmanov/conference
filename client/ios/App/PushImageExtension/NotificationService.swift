import UserNotifications

/// Загружает `senderAvatarUrl` из payload и прикрепляет как вложение (rich notification).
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

        downloadAttachment(url: url) { attachment in
            if let attachment {
                best.attachments = [attachment]
            }
            contentHandler(best)
        }
    }

    override func serviceExtensionTimeWillExpire() {
        if let contentHandler, let bestAttemptContent {
            contentHandler(bestAttemptContent)
        }
    }

    private func downloadAttachment(
        url: URL,
        completion: @escaping (UNNotificationAttachment?) -> Void,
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
                let att = try UNNotificationAttachment(
                    identifier: "avatar",
                    url: dest,
                    options: nil,
                )
                completion(att)
            } catch {
                completion(nil)
            }
        }
        task.resume()
    }

    /// Только форматы, которые система стабильно принимает для вложений.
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
