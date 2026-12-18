import SwiftUI
import UserNotifications

/// Here to receive the push token, which SwiftUI has no hook for, and to
/// handle notification presentation and actions.
final class AppDelegate: NSObject, UIApplicationDelegate, UNUserNotificationCenterDelegate {
    /// The conversation a tapped notification asks for, until the app has opened it.
    @MainActor static var tappedChat: (thread: String, title: String)?

    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
        UNUserNotificationCenter.current().delegate = self
        return true
    }

    /// Only chat messages interrupt someone using Sprite. Workflow news
    /// shares the same push kind, but has no conversation to open.
    func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification, withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void) {
        let info = notification.request.content.userInfo
        let sprite = info["sprite"] as? [String: Any]
        let isChat = sprite?["kind"] as? String == "news" && info["sprite-chat"] is String
        completionHandler(isChat ? [.banner, .list, .sound] : [])
    }

    /// A button on a notification was tapped: give the run its answer
    /// without opening the app. A plain tap opens the app as usual.
    func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse, withCompletionHandler completionHandler: @escaping () -> Void) {
        let info = response.notification.request.content.userInfo
        let word = response.actionIdentifier
        // A plain tap on something said in a conversation opens that conversation.
        if word == UNNotificationDefaultActionIdentifier, let thread = info["sprite-chat"] as? String {
            let title = response.notification.request.content.title
            DispatchQueue.main.async {
                AppDelegate.tappedChat = (thread, title)
                NotificationCenter.default.post(name: .spriteOpenChat, object: nil)
            }
        }
        guard let run = info["sprite-run"] as? String, !run.isEmpty, word != UNNotificationDefaultActionIdentifier, word != UNNotificationDismissActionIdentifier else {
            completionHandler()
            return
        }
        DispatchQueue.global(qos: .userInitiated).async {
            if !answerRun(secrets: KeychainSecrets(), run: run, word: word) {
                let content = UNMutableNotificationContent()
                content.title = "Your answer did not get through"
                content.body = "Open Sprite to answer again."
                center.add(UNNotificationRequest(identifier: "sprite-answer-\(run)", content: content, trigger: nil))
            }
            // UIKit takes its snapshot of the app from this call, and stops
            // the app if it comes from any thread but the main one.
            DispatchQueue.main.async { completionHandler() }
        }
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
