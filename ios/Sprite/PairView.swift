import SwiftUI

/// First run: claim the box with the link or the code from its log.
/// Scanning the QR code with the camera opens the same `sprite://` link.
struct PairView: View {
    @EnvironmentObject var model: AppModel
    @State private var name = ""
    @State private var link = ""
    @State private var addr = ""
    @State private var code = ""
    @State private var boxKey: String?
    @State private var busy = false

    var body: some View {
        NavigationStack {
            Form {
                Section("You") {
                    TextField("Your name", text: $name).textContentType(.givenName)
                }
                Section {
                    TextField("sprite://claim?…", text: $link, axis: .vertical)
                        .textInputAutocapitalization(.never).autocorrectionDisabled()
                    Button("Claim with this link") { run { await model.claim(link: link, addr: addr.isEmpty ? nil : addr, name: name) } }
                        .disabled(name.isEmpty || link.isEmpty || busy)
                } header: { Text("Scan or paste the link") } footer: {
                    Text("Point the camera at the code your Sprite shows in its log, or paste the link here.")
                }
                Section {
                    TextField("Address, such as 192.168.1.20:8443", text: $addr)
                        .textInputAutocapitalization(.never).autocorrectionDisabled().keyboardType(.URL)
                    TextField("Claim code, such as K7QX-2MFD", text: $code)
                        .textInputAutocapitalization(.characters).autocorrectionDisabled()
                    if let boxKey {
                        LabeledContent("Box key", value: boxKey).font(.body.monospaced())
                        Button("It matches the log. Claim") { run { await model.claim(addr: addr, code: code, name: name) } }
                            .disabled(busy)
                    } else {
                        Button("Check the box key") {
                            run {
                                let addr = addr
                                do { boxKey = try await model.core { try $0.boxKeyAt(addr: addr) } } catch { model.show(error) }
                            }
                        }.disabled(name.isEmpty || addr.isEmpty || code.isEmpty || busy)
                    }
                } header: { Text("Or type it") } footer: {
                    Text("Compare the box key with the one in your Sprite's log before you claim.")
                }
            }
            .navigationTitle("Set up Sprite")
            .onChange(of: addr) { boxKey = nil }
            .onChange(of: model.pendingLink, initial: true) { if let l = model.pendingLink { link = l } }
            .alert("Sprite", isPresented: .constant(model.message != nil), presenting: model.message) { _ in
                Button("OK") { model.message = nil }
            } message: { Text($0) }
        }
    }

    private func run(_ body: @escaping () async -> Void) {
        busy = true
        Task { await body(); busy = false }
    }
}
