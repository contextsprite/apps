import SwiftUI

/// What stands over a screen while the box does not answer: it says so,
/// and leads only to trying again and to the box's own page.
struct OutOfReachCard: View {
    @EnvironmentObject var model: AppModel
    @State private var trying = false

    var body: some View {
        VStack(spacing: 10) {
            Image(systemName: "wifi.slash")
                .font(.system(size: 34, weight: .semibold))
                .frame(width: 84, height: 84)
                .background(Color.spriteAmber, in: Circle())
                .foregroundStyle(Color.spriteNavy)
            Text("Your box is out of reach").font(.headline)
            Text("Check that it is on, and that this device is on its network.")
                .font(.subheadline).foregroundStyle(.secondary).multilineTextAlignment(.center)
            Button(trying ? "Trying" : "Try again") { again() }
                .buttonStyle(SecondaryButtonStyle())
                .disabled(trying)
            Button("Your box") { model.showBox = true }
                .buttonStyle(SecondaryButtonStyle())
        }
        .padding(.horizontal, 28)
    }

    private func again() {
        trying = true
        Task {
            await model.reach()
            trying = false
        }
    }
}

private struct OutOfReach: ViewModifier {
    @EnvironmentObject var model: AppModel

    func body(content: Content) -> some View {
        content
            .disabled(model.offline)
            .opacity(model.offline ? 0.15 : 1)
            .overlay { if model.offline { OutOfReachCard() } }
            .onChange(of: model.offline) {
                // A keyboard left up would stand over the card.
                if model.offline {
                    UIApplication.shared.sendAction(#selector(UIResponder.resignFirstResponder), to: nil, from: nil, for: nil)
                }
            }
    }
}

extension View {
    /// Nothing on this screen can be used while the box is out of reach.
    func outOfReach() -> some View { modifier(OutOfReach()) }
}
