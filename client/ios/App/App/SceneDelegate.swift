import UIKit
import Capacitor

/**
 * UIScene lifecycle (iOS 13+) — убирает предупреждение
 * «CLIENT OF UIKIT REQUIRES UPDATE: This process does not adopt UIScene lifecycle».
 * OAuth deep link (`dialogium://`) при многооконной сцене приходит сюда — пробрасываем в Capacitor.
 */
class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options connectionOptions: UIScene.ConnectionOptions) {
        forwardOpen(connectionOptions.urlContexts)
        if let activity = connectionOptions.userActivities.first {
            _ = ApplicationDelegateProxy.shared.application(
                UIApplication.shared,
                continue: activity,
                restorationHandler: { _ in }
            )
        }
    }

    func scene(_ scene: UIScene, openURLContexts URLContexts: Set<UIOpenURLContext>) {
        forwardOpen(URLContexts)
    }

    func scene(_ scene: UIScene, continue userActivity: NSUserActivity) {
        _ = ApplicationDelegateProxy.shared.application(
            UIApplication.shared,
            continue: userActivity,
            restorationHandler: { _ in }
        )
    }

    private func forwardOpen(_ contexts: Set<UIOpenURLContext>) {
        guard let ctx = contexts.first else { return }
        _ = ApplicationDelegateProxy.shared.application(
            UIApplication.shared,
            open: ctx.url,
            options: [:]
        )
    }
}
