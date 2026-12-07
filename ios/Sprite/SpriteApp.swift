import SwiftUI
import UserNotifications

/// Here to receive the push token, which SwiftUI has no hook for, and to
/// let what the box tells the person show while the app is open.
final class AppDelegate: NSObject, UIApplicationDelegate, UNUserNotificationCenterDelegate {
    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
        UNUserNotificationCenter.current().delegate = self
        return true
    }

    /// iOS shows no banner for an app that is open unless asked. A restart
    /// or a check-in needs none then; news from a workflow does.
    func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification, withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void) {
        let info = notification.request.content.userInfo["sprite"] as? [String: Any]
        completionHandler(info?["kind"] as? String == "news" ? [.banner, .list, .sound] : [])
    }

    func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data) {
        let hex = deviceToken.map { String(format: "%02x", $0) }.joined()
        NotificationCenter.default.post(name: .spritePushToken, object: hex)
    }

    func application(_ application: UIApplication, didFailToRegisterForRemoteNotificationsWithError error: Error) {
        NotificationCenter.default.post(name: .spritePushToken, object: nil)
    }
}

@main
struct SpriteApp: App {
    @UIApplicationDelegateAdaptor(AppDelegate.self) private var delegate
    @StateObject private var model = AppModel()

    var body: some Scene {
        WindowGroup {
            Group {
                // Stay in setup until the person has seen the "you're paired" screen.
                if model.paired && !model.justPaired {
                    MainView()
                } else {
                    OnboardingView()
                }
            }
            .environmentObject(model)
            // sprite://claim?… from Notes, Mail or the camera pairs a box;
            // sprite://approve?… from a sign-in page shows who is asking.
            .onOpenURL { model.open($0) }
        }
    }
}
