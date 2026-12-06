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
            // sprite://claim?… from Notes, Mail or the camera pairs a box;
            // sprite://approve?… from a sign-in page shows who is asking.
            .onOpenURL { model.open($0) }
        }
    }
}
