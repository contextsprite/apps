import SwiftUI

@main
struct SpriteApp: App {
    @StateObject private var model = AppModel()

    var body: some Scene {
        WindowGroup {
            Group {
                if model.paired {
                    NotesListView()
                } else {
                    PairView()
                }
            }
            .environmentObject(model)
            // A sprite://claim?... link opened from Notes, Mail or the camera.
            .onOpenURL { model.pendingLink = $0.absoluteString }
        }
    }
}
