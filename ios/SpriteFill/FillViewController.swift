import AuthenticationServices
import SwiftUI
import UIKit

/// "Sprite" under AutoFill in a text field of another app: the person
/// says what the form wants, the box looks it up, and the value they tap
/// is typed into the field. Like the share extension, it works from the
/// keychain alone. iOS does not say which app or site the field is in.
final class FillViewController: ASCredentialProviderViewController {
    private let model = FillModel()

    /// A text field anywhere: AutoFill, then Sprite.
    @available(iOS 18.0, *)
    override func prepareInterfaceForUserChoosingTextToInsert() {
        show(FillSheet(
            model: model,
            cancel: { [weak self] in self?.cancel() },
            insert: { [weak self] text in self?.extensionContext.completeRequest(withTextToInsert: text) }
        ))
    }

    // Sprite keeps no passwords: asked for one, it says so.
    override func prepareCredentialList(for serviceIdentifiers: [ASCredentialServiceIdentifier]) {
        show(NoPasswords(cancel: { [weak self] in self?.cancel() }))
    }

    override func prepareInterfaceToProvideCredential(for credentialIdentity: ASPasswordCredentialIdentity) {
        show(NoPasswords(cancel: { [weak self] in self?.cancel() }))
    }

    override func provideCredentialWithoutUserInteraction(for credentialIdentity: ASPasswordCredentialIdentity) {
        extensionContext.cancelRequest(withError: ASExtensionError(.credentialIdentityNotFound))
    }

    private func cancel() {
        extensionContext.cancelRequest(withError: ASExtensionError(.userCanceled))
    }

    private func show(_ sheet: some View) {
        let host = UIHostingController(rootView: sheet)
        addChild(host)
        host.view.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(host.view)
        NSLayoutConstraint.activate([
            host.view.topAnchor.constraint(equalTo: view.topAnchor),
            host.view.bottomAnchor.constraint(equalTo: view.bottomAnchor),
            host.view.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            host.view.trailingAnchor.constraint(equalTo: view.trailingAnchor),
        ])
        host.didMove(toParent: self)
    }
}

/// One thing said in the sheet, with the values the box gave with it.
struct FillLine: Identifiable {
    let id = UUID()
    var mine: Bool
    var text: String
    var values: [FillRow] = []
    var failed = false
}

@MainActor
final class FillModel: ObservableObject {
    @Published var lines: [FillLine] = []
    @Published var draft = ""
    @Published var asking = false

    var canAsk: Bool { !asking && !draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }

    func ask() async {
        let words = draft.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !asking, !words.isEmpty else { return }
        draft = ""
        lines.append(FillLine(mine: true, text: words))
        asking = true
        // What the box said is sent back as it was shown: the values too.
        let said = lines.filter { !$0.failed }.map { line in
            FillTurn(mine: line.mine, text: ([line.text] + line.values.map { "\($0.label) | \($0.value)" }).filter { !$0.isEmpty }.joined(separator: "\n"))
        }
        let reply = await Task.detached { fillAsk(secrets: KeychainSecrets(), said: said) }.value
        asking = false
        if !reply.problem.isEmpty {
            lines.append(FillLine(mine: false, text: reply.problem, failed: true))
        } else if reply.values.isEmpty && reply.say.isEmpty {
            lines.append(FillLine(mine: false, text: "Your box found nothing for that.", failed: true))
        } else {
            lines.append(FillLine(mine: false, text: reply.say, values: reply.values))
        }
    }
}

struct FillSheet: View {
    @ObservedObject var model: FillModel
    let cancel: () -> Void
    let insert: (String) -> Void
    @FocusState private var writing: Bool

    var body: some View {
        NavigationStack {
            ScrollViewReader { scroll in
                ScrollView {
                    VStack(alignment: .leading, spacing: 12) {
                        if model.lines.isEmpty {
                            Text("Say what this form needs, such as “IBAN of the joint account” or “my policy number for the car”.")
                                .font(.subheadline).foregroundStyle(.secondary)
                                .frame(maxWidth: .infinity, alignment: .leading)
                        }
                        ForEach(model.lines) { line in row(line).id(line.id) }
                        if model.asking {
                            HStack(spacing: 10) { ProgressView(); Text("Looking…").foregroundStyle(.secondary) }.id("asking")
                        }
                    }
                    .padding()
                }
                .onChange(of: model.lines.count) { withAnimation { scroll.scrollTo(model.lines.last?.id, anchor: .bottom) } }
            }
            .safeAreaInset(edge: .bottom) { composer }
            .navigationTitle("Sprite")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Cancel", action: cancel) } }
            .onAppear { writing = true }
        }
    }

    @ViewBuilder
    private func row(_ line: FillLine) -> some View {
        if line.mine {
            Text(line.text)
                .padding(.horizontal, 14).padding(.vertical, 10)
                .foregroundStyle(.white)
                .background(Color.accentColor, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
                .frame(maxWidth: .infinity, alignment: .trailing)
        } else {
            VStack(alignment: .leading, spacing: 8) {
                if !line.text.isEmpty {
                    HStack(alignment: .firstTextBaseline, spacing: 6) {
                        if line.failed { Image(systemName: "exclamationmark.triangle.fill").foregroundStyle(.orange) }
                        Text(line.text)
                    }
                }
                ForEach(Array(line.values.enumerated()), id: \.offset) { _, value in
                    Button { insert(value.value) } label: {
                        HStack(spacing: 12) {
                            VStack(alignment: .leading, spacing: 2) {
                                Text(value.value).font(.body.monospaced()).foregroundStyle(.primary).lineLimit(3).multilineTextAlignment(.leading)
                                if !value.label.isEmpty { Text(value.label).font(.footnote).foregroundStyle(.secondary) }
                            }
                            Spacer(minLength: 8)
                            Image(systemName: "text.insert").foregroundStyle(Color.accentColor)
                        }
                        .padding(12)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .background(Color.secondary.opacity(0.12), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                    }
                    .buttonStyle(.plain)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
    }

    private var composer: some View {
        HStack(alignment: .bottom, spacing: 8) {
            TextField("What does the form need?", text: $model.draft, axis: .vertical)
                .lineLimit(1...4)
                .focused($writing)
                .submitLabel(.send)
                .padding(.horizontal, 14).padding(.vertical, 10)
                .background(Color.secondary.opacity(0.12), in: RoundedRectangle(cornerRadius: 20, style: .continuous))
            Button { Task { await model.ask() } } label: {
                Image(systemName: "arrow.up.circle.fill").font(.system(size: 32))
            }
            .disabled(!model.canAsk)
        }
        .padding(.horizontal).padding(.vertical, 8)
        .background(.bar)
    }
}

/// Shown where iOS asks Sprite for a password.
struct NoPasswords: View {
    let cancel: () -> Void

    var body: some View {
        NavigationStack {
            VStack(spacing: 12) {
                Image(systemName: "text.insert").font(.largeTitle).foregroundStyle(.secondary)
                Text("Sprite keeps no passwords.").font(.headline)
                Text("In a text field, choose AutoFill and then Sprite to have your box find what goes in.")
                    .font(.subheadline).foregroundStyle(.secondary).multilineTextAlignment(.center)
            }
            .padding(32)
            .navigationTitle("Sprite")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Cancel", action: cancel) } }
        }
    }
}
