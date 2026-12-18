import SwiftUI

#if !targetEnvironment(macCatalyst)
import AVFoundation
import VisionKit

/// The camera, looking for the `sprite://claim` QR code a box prints.
struct CodeScanner: UIViewControllerRepresentable {
    let found: (String) -> Void

    /// False on devices whose camera can't scan (and in the simulator).
    static var supported: Bool { DataScannerViewController.isSupported }

    func makeCoordinator() -> Coordinator { Coordinator(found: found) }

    func makeUIViewController(context: Context) -> DataScannerViewController {
        let scanner = DataScannerViewController(
            recognizedDataTypes: [.barcode(symbologies: [.qr])],
            qualityLevel: .balanced,
            recognizesMultipleItems: false,
            isHighlightingEnabled: true)
        scanner.delegate = context.coordinator
        try? scanner.startScanning()
        return scanner
    }

    func updateUIViewController(_ scanner: DataScannerViewController, context: Context) {}

    static func dismantleUIViewController(_ scanner: DataScannerViewController, coordinator: Coordinator) {
        scanner.stopScanning()
    }

    @MainActor
    final class Coordinator: NSObject, DataScannerViewControllerDelegate {
        let found: (String) -> Void
        private var done = false

        init(found: @escaping (String) -> Void) { self.found = found }

        func dataScanner(_ scanner: DataScannerViewController, didAdd added: [RecognizedItem], allItems: [RecognizedItem]) {
            guard !done else { return }
            for item in added {
                if case .barcode(let code) = item, let text = code.payloadStringValue, text.hasPrefix("sprite://") {
                    done = true
                    found(text)
                    return
                }
            }
        }
    }
}

/// The scanner with a hint and a way out, shown over the setup screens.
struct ScanSheet: View {
    let found: (String) -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var allowed: Bool?

    var body: some View {
        ZStack {
            Color.black.ignoresSafeArea()
            if allowed == true {
                CodeScanner(found: found).ignoresSafeArea()
            } else if allowed == false {
                VStack(spacing: 16) {
                    SymbolTile(symbol: "camera.fill", tint: .spriteSky, size: 56)
                    Text("Sprite can't use the camera").font(.title3.bold())
                    Text("Allow camera access in Settings, or go back and type the address and claim code instead.")
                        .multilineTextAlignment(.center)
                    Button("Open Settings") {
                        if let url = URL(string: UIApplication.openSettingsURLString) { UIApplication.shared.open(url) }
                    }.buttonStyle(PrimaryButtonStyle())
                }
                .foregroundStyle(.white)
                .padding(32)
            }
            VStack {
                HStack {
                    Spacer()
                    Button { dismiss() } label: {
                        Text("Cancel")
                            .font(.body.weight(.semibold))
                            .foregroundStyle(Color.spriteNavy)
                            .padding(.horizontal, 16)
                            .frame(minHeight: 44)
                            .background(Color.spriteCream, in: Capsule())
                            .contentShape(Rectangle())
                    }
                    .buttonStyle(.borderless)
                }
                Spacer()
                if allowed == true {
                    Text("Point the camera at the QR code in your box's log")
                        .font(.callout.weight(.medium))
                        .foregroundStyle(Color.spriteCream)
                        .padding(.horizontal, 16).padding(.vertical, 10)
                        .background(Color.spriteNavy.opacity(0.9), in: Capsule())
                }
            }
            .padding(20)
        }
        .task { allowed = await AVCaptureDevice.requestAccess(for: .video) }
    }
}
#endif
