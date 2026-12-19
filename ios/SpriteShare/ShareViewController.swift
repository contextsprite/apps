import ImageIO
import SwiftUI
import UIKit
import UniformTypeIdentifiers

/// "Sprite" on the share sheet of other apps: what is shared goes into the
/// conversation with the box, with a message if the person writes one.
/// Like the notification extension, it works from the keychain alone.
final class ShareViewController: UIViewController {
    private let model = ShareModel()

    override func viewDidLoad() {
        super.viewDidLoad()
        let sheet = ShareSheet(
            model: model,
            cancel: { [weak self] in self?.extensionContext?.cancelRequest(withError: CocoaError(.userCancelled)) },
            done: { [weak self] in self?.extensionContext?.completeRequest(returningItems: nil) }
        )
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

        let items = extensionContext?.inputItems as? [NSExtensionItem] ?? []
        let providers = items.flatMap { $0.attachments ?? [] }
        Task { await model.load(providers) }
    }
}

/// One thing the other app handed over.
struct SharedThing: Identifiable {
    let id = UUID()
    /// What the row says: a file's name, or the link or text itself.
    var name: String
    /// A file or photo, handed to the box as it is.
    var data: Data?
    /// A link or text, which goes into the message.
    var words: String?
    var picture: UIImage?
}

@MainActor
final class ShareModel: ObservableObject {
    /// The most things taken from one share, as in the conversation.
    static let most = 4
    /// The longest side a photo is handed over with, as in the app.
    static let longest = 1568

    @Published var things: [SharedThing] = []
    @Published var reading = true
    @Published var message = ""
    @Published var sending = false
    @Published var problem: String?

    var canSend: Bool { !reading && !sending && !things.isEmpty }

    func load(_ providers: [NSItemProvider]) async {
        for provider in providers.prefix(Self.most) {
            if let thing = await Self.read(provider) { things.append(thing) }
        }
        reading = false
        if things.isEmpty { problem = "Sprite can't take what this app shared." }
    }

    /// Hand it all to the box. True when it was said.
    func send() async -> Bool {
        sending = true
        problem = nil
        var lines = things.compactMap(\.words)
        let said = message.trimmingCharacters(in: .whitespacesAndNewlines)
        if !said.isEmpty { lines.insert(said, at: 0) }
        let text = lines.joined(separator: "\n\n")
        let files = things.compactMap { thing in thing.data.map { SharedFile(name: thing.name, data: $0) } }
        let trouble = await Task.detached { shareToChat(secrets: KeychainSecrets(), text: text, files: files) }.value
        sending = false
        if trouble.isEmpty { return true }
        problem = trouble
        return false
    }

    private static func read(_ provider: NSItemProvider) async -> SharedThing? {
        if provider.hasItemConformingToTypeIdentifier(UTType.image.identifier) {
            guard let (_, data) = await file(provider, type: .image), let small = small(data) else { return nil }
            return SharedThing(name: "Photo.jpg", data: small, picture: UIImage(data: small))
        }
        if provider.hasItemConformingToTypeIdentifier(UTType.fileURL.identifier) {
            return await document(provider)
        }
        if provider.hasItemConformingToTypeIdentifier(UTType.url.identifier) {
            guard let link = await item(provider, type: .url) else { return nil }
            return SharedThing(name: link, words: link)
        }
        if provider.hasItemConformingToTypeIdentifier(UTType.plainText.identifier) {
            guard let text = await item(provider, type: .plainText), !text.isEmpty else { return nil }
            return SharedThing(name: text, words: text)
        }
        return await document(provider)
    }

    /// A file of any kind, with the name it came with.
    private static func document(_ provider: NSItemProvider) async -> SharedThing? {
        guard let (name, data) = await file(provider, type: .data) else { return nil }
        return SharedThing(name: name, data: data)
    }

    /// The bytes behind a provider and the name of the file they came in.
    /// The file is only there while the provider's answer runs.
    private static func file(_ provider: NSItemProvider, type: UTType) async -> (String, Data)? {
        await withCheckedContinuation { (done: CheckedContinuation<(String, Data)?, Never>) in
            _ = provider.loadFileRepresentation(forTypeIdentifier: type.identifier) { url, _ in
                guard let url, let data = try? Data(contentsOf: url) else {
                    done.resume(returning: nil)
                    return
                }
                done.resume(returning: (url.lastPathComponent, data))
            }
        }
    }

    /// A link or a piece of text, as words.
    private static func item(_ provider: NSItemProvider, type: UTType) async -> String? {
        await withCheckedContinuation { (done: CheckedContinuation<String?, Never>) in
            provider.loadItem(forTypeIdentifier: type.identifier, options: nil) { item, _ in
                if let url = item as? URL {
                    done.resume(returning: url.absoluteString)
                } else if let text = item as? String {
                    done.resume(returning: text)
                } else if let data = item as? Data {
                    done.resume(returning: String(data: data, encoding: .utf8))
                } else {
                    done.resume(returning: nil)
                }
            }
        }
    }

    /// A picture as a JPEG no larger than the app sends, made without
    /// holding the whole picture in memory: an extension has little.
    private static func small(_ data: Data) -> Data? {
        guard let source = CGImageSourceCreateWithData(data as CFData, nil) else { return nil }
        let options: [CFString: Any] = [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceThumbnailMaxPixelSize: longest,
        ]
        guard let image = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary) else { return nil }
        return UIImage(cgImage: image).jpegData(compressionQuality: 0.8)
    }
}

struct ShareSheet: View {
    @ObservedObject var model: ShareModel
    let cancel: () -> Void
    let done: () -> Void
    @FocusState private var writing: Bool

    var body: some View {
        NavigationStack {
            List {
                if let problem = model.problem {
                    Section { Label(problem, systemImage: "exclamationmark.triangle.fill").font(.footnote) }
                }
                if model.reading {
                    Section { HStack(spacing: 10) { ProgressView(); Text("Reading…").foregroundStyle(.secondary) } }
                }
                if !model.things.isEmpty {
                    Section {
                        ForEach(model.things) { thing in
                            HStack(spacing: 12) {
                                picture(thing)
                                Text(thing.name).font(.subheadline).lineLimit(3)
                            }
                        }
                    }
                    Section {
                        TextField("Add a message", text: $model.message, axis: .vertical)
                            .lineLimit(1...6)
                            .focused($writing)
                    }
                }
            }
            .navigationTitle("Sprite")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel", action: cancel).disabled(model.sending) }
                ToolbarItem(placement: .confirmationAction) {
                    if model.sending {
                        ProgressView()
                    } else {
                        Button("Send") { Task { if await model.send() { done() } } }.fontWeight(.semibold).disabled(!model.canSend)
                    }
                }
            }
            .onChange(of: model.reading) { if !model.reading && !model.things.isEmpty { writing = true } }
        }
    }

    @ViewBuilder
    private func picture(_ thing: SharedThing) -> some View {
        if let picture = thing.picture {
            Image(uiImage: picture).resizable().scaledToFill().frame(width: 44, height: 44).clipShape(RoundedRectangle(cornerRadius: 8))
        } else {
            Image(systemName: thing.data != nil ? "doc.fill" : thing.words?.hasPrefix("http") == true ? "link" : "text.alignleft")
                .font(.title3).foregroundStyle(.secondary).frame(width: 44, height: 44)
                .background(Color.secondary.opacity(0.12), in: RoundedRectangle(cornerRadius: 8))
        }
    }
}
