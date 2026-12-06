import SwiftUI

@main
struct SpriteApp: App {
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
            // A sprite://claim?... link opened from Notes, Mail or the camera.
            .onOpenURL { model.pendingLink = $0.absoluteString }
        }
    }
}
