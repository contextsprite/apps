import AVFoundation
import Speech
import SwiftUI
import UIKit

/// Photos and voice notes in a conversation: making a photo small enough
/// to hand over, recording a voice note and writing down what was said in
/// it on this device, and showing or playing them again from the box.

enum Photo {
    /// The longest side a photo is handed over with, in pixels: enough to
    /// read a receipt or a letter, and small enough for the box to take.
    static let longest: CGFloat = 1568

    /// A picture as a JPEG no larger than that, whatever it came as.
    static func small(_ image: UIImage) -> Data? {
        let pixels = CGSize(width: image.size.width * image.scale, height: image.size.height * image.scale)
        guard pixels.width > 0, pixels.height > 0 else { return nil }
        let scale = min(1, longest / max(pixels.width, pixels.height))
        let target = CGSize(width: (pixels.width * scale).rounded(), height: (pixels.height * scale).rounded())
        let format = UIGraphicsImageRendererFormat.default()
        format.scale = 1
        format.opaque = true
        let drawn = UIGraphicsImageRenderer(size: target, format: format).image { _ in
            // White behind a picture that is see-through in places.
            UIColor.white.setFill()
            UIRectFill(CGRect(origin: .zero, size: target))
            image.draw(in: CGRect(origin: .zero, size: target))
        }
        return drawn.jpegData(compressionQuality: 0.8)
    }
}

/// The bytes of the photos and voice notes this phone has seen, by the id
/// the box gave them: what was just handed over, and what was fetched to
/// show or play. Kept while there is room, and never on disk.
@MainActor
final class MediaStore {
    static let shared = MediaStore()
    private let kept = NSCache<NSString, NSData>()

    func data(_ id: String) -> Data? {
        kept.object(forKey: id as NSString).map { $0 as Data }
    }

    func keep(_ data: Data, for id: String) {
        kept.setObject(data as NSData, forKey: id as NSString)
    }

    /// The bytes of a file, from here or else from the box.
    func load(_ id: String, with model: AppModel) async -> Data? {
        if let data = data(id) { return data }
        // Off the queue the rest of the app's calls wait on.
        guard let body = try? await model.coreWaiting({ try $0.file(id: id) }) else { return nil }
        keep(body.data, for: id)
        return body.data
    }
}

/// A photo in a conversation or a notice, by the id the box gave it:
/// small where it stands, large on a tap.
struct PhotoThumb: View {
    @EnvironmentObject var model: AppModel
    let id: String
    var side: CGFloat = 180
    @State private var image: UIImage?
    @State private var large = false

    var body: some View {
        Button {
            if image != nil { large = true }
        } label: {
            ZStack {
                Color(.secondarySystemBackground)
                if let image {
                    Image(uiImage: image).resizable().scaledToFill()
                } else {
                    Image(systemName: "photo").font(.title2).foregroundStyle(.secondary)
                }
            }
            .frame(width: side, height: side)
            .clipShape(RoundedRectangle(cornerRadius: side > 100 ? 16 : 10, style: .continuous))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Photo")
        .task(id: id) {
            if let data = await MediaStore.shared.load(id, with: model) { image = UIImage(data: data) }
        }
        .fullScreenCover(isPresented: $large) { PhotoPage(image: image) }
    }
}

/// A photo, as large as the screen.
private struct PhotoPage: View {
    let image: UIImage?
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            ZStack {
                Color.black.ignoresSafeArea()
                if let image { Image(uiImage: image).resizable().scaledToFit() }
            }
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } } }
        }
        // Light controls on the black behind the photo.
        .preferredColorScheme(.dark)
    }
}

/// A voice note in a conversation: a button to hear it, and under it
/// what the phone heard said in it.
struct VoiceChip: View {
    @EnvironmentObject var model: AppModel
    let file: ChatFileRow
    let mine: Bool
    @StateObject private var player = VoicePlayer()

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Button {
                Task { await toggle() }
            } label: {
                HStack(spacing: 8) {
                    Image(systemName: player.playing ? "pause.fill" : "play.fill").frame(width: 20)
                    Image(systemName: "waveform")
                    Text("Voice note").font(.subheadline.weight(.medium))
                }
                .frame(minHeight: 28)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel(player.playing ? "Stop the voice note" : "Play the voice note")
            if !file.heard.isEmpty {
                Text(file.heard).font(.body).textSelection(.enabled)
            }
        }
        .padding(.horizontal, 14).padding(.vertical, 10)
        .foregroundStyle(mine ? Color.spriteCream : Color.primary)
        .background(mine ? Color.spriteNavy : Color(.secondarySystemBackground), in: RoundedRectangle(cornerRadius: 18, style: .continuous))
        .onDisappear { player.stop() }
    }

    private func toggle() async {
        if player.playing {
            player.stop()
        } else if let data = await MediaStore.shared.load(file.id, with: model) {
            player.play(data)
        }
    }
}

/// Plays one voice note.
@MainActor
final class VoicePlayer: NSObject, ObservableObject, AVAudioPlayerDelegate {
    @Published var playing = false
    private var player: AVAudioPlayer?

    func play(_ data: Data) {
        do {
            try AVAudioSession.sharedInstance().setCategory(.playback, mode: .spokenAudio)
            try AVAudioSession.sharedInstance().setActive(true)
            let player = try AVAudioPlayer(data: data)
            player.delegate = self
            self.player = player
            playing = player.play()
        } catch {
            playing = false
        }
    }

    func stop() {
        guard player != nil else { return }
        player?.stop()
        player = nil
        playing = false
        // Whatever played before may carry on.
        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
    }

    nonisolated func audioPlayerDidFinishPlaying(_ player: AVAudioPlayer, successfully flag: Bool) {
        Task { @MainActor in self.stop() }
    }
}

/// Why a voice note could not be made, in words for the person.
enum VoiceTrouble: LocalizedError {
    case microphone
    case speech
    case notHere
    case recording
    case noWords

    var errorDescription: String? {
        switch self {
        case .microphone: return "Sprite may not use the microphone. Allow it in Settings to send voice notes."
        case .speech: return "Sprite may not use speech recognition. Allow it in Settings to send voice notes."
        case .notHere: return "This device cannot write down speech by itself in your language, so voice notes are off."
        case .recording: return "The recording could not be started."
        case .noWords: return "Sprite could not make out any words. Try again, or type it."
        }
    }
}

/// Records one voice note at a time, to a file that is replaced by the next.
@MainActor
final class VoiceRecorder: NSObject, ObservableObject {
    @Published var recording = false
    /// When the recording under way began.
    @Published var began = Date.now
    private var recorder: AVAudioRecorder?
    private var starting = false

    private var file: URL {
        FileManager.default.temporaryDirectory.appendingPathComponent("voice-note.m4a")
    }

    /// Start recording. Asks for the microphone and for speech recognition
    /// the first time, and says no before recording anything it could not
    /// write down on this device.
    func start() async throws {
        guard !starting, recorder == nil else { return }
        starting = true
        defer { starting = false }
        guard await AVCaptureDevice.requestAccess(for: .audio) else { throw VoiceTrouble.microphone }
        guard await Heard.allowed() else { throw VoiceTrouble.speech }
        guard Heard.onDevice else { throw VoiceTrouble.notHere }
        let session = AVAudioSession.sharedInstance()
        try session.setCategory(.playAndRecord, mode: .default, options: [.defaultToSpeaker])
        try session.setActive(true)
        let settings: [String: Any] = [
            AVFormatIDKey: Int(kAudioFormatMPEG4AAC),
            AVSampleRateKey: 22_050,
            AVNumberOfChannelsKey: 1,
            AVEncoderAudioQualityKey: AVAudioQuality.medium.rawValue,
        ]
        try? FileManager.default.removeItem(at: file)
        let recorder = try AVAudioRecorder(url: file, settings: settings)
        guard recorder.record() else { throw VoiceTrouble.recording }
        self.recorder = recorder
        began = .now
        recording = true
    }

    /// Stop, and give the file that was recorded.
    func stop() -> URL? {
        guard let recorder else { return nil }
        recorder.stop()
        self.recorder = nil
        recording = false
        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
        return file
    }

    /// Stop and throw the recording away.
    func cancel() {
        if let url = stop() { try? FileManager.default.removeItem(at: url) }
    }
}

/// What was said in a recording, written down on this device: the sound
/// is not sent anywhere to be recognised.
enum Heard {
    static func allowed() async -> Bool {
        await withCheckedContinuation { done in
            SFSpeechRecognizer.requestAuthorization { done.resume(returning: $0 == .authorized) }
        }
    }

    /// Whether this device can write down speech in its own language by itself.
    static var onDevice: Bool {
        guard let recognizer = SFSpeechRecognizer() else { return false }
        return recognizer.supportsOnDeviceRecognition
    }

    /// The words in a recording; empty when none could be made out.
    static func words(in url: URL) async -> String {
        guard let recognizer = SFSpeechRecognizer(), recognizer.isAvailable, recognizer.supportsOnDeviceRecognition else { return "" }
        let request = SFSpeechURLRecognitionRequest(url: url)
        request.requiresOnDeviceRecognition = true
        request.shouldReportPartialResults = false
        request.addsPunctuation = true
        let once = Once()
        let words: String = await withCheckedContinuation { done in
            // A recogniser that never answers is given up on.
            DispatchQueue.global().asyncAfter(deadline: .now() + 45) { once.run { done.resume(returning: "") } }
            _ = recognizer.recognitionTask(with: request) { result, error in
                if let result, result.isFinal {
                    once.run { done.resume(returning: result.bestTranscription.formattedString) }
                } else if error != nil {
                    // Silence comes back as an error too: no words either way.
                    once.run { done.resume(returning: "") }
                }
            }
        }
        // The recogniser stays until it is done.
        withExtendedLifetime(recognizer) {}
        return words
    }

    /// Lets the first of several answers through and drops the rest.
    private final class Once: @unchecked Sendable {
        private var done = false
        private let lock = NSLock()

        func run(_ body: () -> Void) {
            lock.lock()
            let first = !done
            done = true
            lock.unlock()
            if first { body() }
        }
    }
}

/// The camera, for one photo. `taken` is called once, with the photo or
/// with nothing when the person backed out; whoever shows this closes it then.
struct CameraPicker: UIViewControllerRepresentable {
    let taken: (UIImage?) -> Void

    static var available: Bool { UIImagePickerController.isSourceTypeAvailable(.camera) }

    func makeCoordinator() -> Coordinator { Coordinator(self) }

    func makeUIViewController(context: Context) -> UIImagePickerController {
        let picker = UIImagePickerController()
        picker.sourceType = .camera
        picker.delegate = context.coordinator
        return picker
    }

    func updateUIViewController(_ picker: UIImagePickerController, context: Context) {}

    final class Coordinator: NSObject, UIImagePickerControllerDelegate, UINavigationControllerDelegate {
        let parent: CameraPicker

        init(_ parent: CameraPicker) { self.parent = parent }

        func imagePickerController(_ picker: UIImagePickerController, didFinishPickingMediaWithInfo info: [UIImagePickerController.InfoKey: Any]) {
            parent.taken(info[.originalImage] as? UIImage)
        }

        func imagePickerControllerDidCancel(_ picker: UIImagePickerController) {
            parent.taken(nil)
        }
    }
}
