import SwiftUI

/// Only here to receive the push token, which SwiftUI has no hook for.
final class AppDelegate: NSObject, UIApplicationDelegate {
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
                    NotesListView()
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
