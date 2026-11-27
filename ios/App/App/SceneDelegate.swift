import UIKit
import Capacitor

/// iOS 27 refuses to launch an app that hasn't adopted the scene life cycle
/// ("UIScene life cycle is required"), and Capacitor's template predates it.
/// The window and the Capacitor bridge come from Main.storyboard, named in
/// Info.plist's UIApplicationSceneManifest; this only forwards the URL and
/// user-activity opens that used to arrive at the app delegate, so deep and
/// universal links keep reaching Capacitor's App API.
class SceneDelegate: UIResponder, UIWindowSceneDelegate {

    var window: UIWindow?

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options connectionOptions: UIScene.ConnectionOptions) {
        guard scene is UIWindowScene else { return }
        // a cold start from a link delivers it here, not to openURLContexts
        if let url = connectionOptions.urlContexts.first?.url {
            _ = ApplicationDelegateProxy.shared.application(UIApplication.shared, open: url, options: [:])
        }
        if let activity = connectionOptions.userActivities.first {
            _ = ApplicationDelegateProxy.shared.application(UIApplication.shared, continue: activity, restorationHandler: { _ in })
        }
    }

    func scene(_ scene: UIScene, openURLContexts URLContexts: Set<UIOpenURLContext>) {
        guard let url = URLContexts.first?.url else { return }
        _ = ApplicationDelegateProxy.shared.application(UIApplication.shared, open: url, options: [:])
    }

    func scene(_ scene: UIScene, continue userActivity: NSUserActivity) {
        _ = ApplicationDelegateProxy.shared.application(UIApplication.shared, continue: userActivity, restorationHandler: { _ in })
    }
}
