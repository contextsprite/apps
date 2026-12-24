import CoreImage.CIFilterBuiltins
import SwiftUI

/// The person's devices: which ones have their Sprite, adding one more
/// with a code, taking one off, and whether their other Apple devices may
/// join through iCloud.
struct DevicesView: View {
    @EnvironmentObject var model: AppModel
    @State private var devices: [DeviceRow] = []
    @State private var carried = false
    /// What the box last said about asking first. Nil until it has
    /// answered once: the switch is not offered as Off on a guess.
    @State private var askFirst: Bool?
    /// The waiting device an answer is on its way for.
    @State private var answering: String?
    @State private var problem: String?
    @State private var adding: JoinCodeRow?
    @State private var removing: DeviceRow?
    @State private var renaming: DeviceRow?
    @State private var newName = ""

    var body: some View {
        List {
            if let problem {
                Section { Label(problem, systemImage: "exclamationmark.triangle.fill").font(.footnote) }
            }
            Section {
                ForEach(devices, id: \.id) { device in
                    if device.waiting {
                        waitingRow(device)
                    } else {
                        VStack(alignment: .leading, spacing: 3) {
                            Text(device.name.isEmpty ? "A device" : device.name).font(.headline)
                            Text(line(device)).font(.footnote).foregroundStyle(.secondary)
                        }
                        .swipeActions(edge: .trailing) {
                            if !device.this {
                                Button("Remove", role: .destructive) { removing = device }
                            }
                            Button("Rename") { newName = device.name; renaming = device }.tint(.spriteSky)
                        }
                    }
                }
                Button { add() } label: { Label("Add a device", systemImage: "plus") }
            }
            Section {
                Toggle("Carry my Sprite in iCloud", isOn: Binding(get: { carried }, set: { carry($0) }))
            } footer: {
                Text("Your other Apple devices join without a code. Each one is named here and you are told when it joins.")
            }
            if carried {
                Section {
                    Toggle("Ask me on another device first", isOn: Binding(get: { askFirst ?? false }, set: { ask($0) }))
                        .disabled(askFirst == nil)
                } footer: {
                    Text(askFirst == nil ? "Your Sprite has not said yet whether this is on. It is read again in a moment." : "A device that joins through iCloud waits until you allow it here or on another device you already use. If nobody answers within ten minutes it is turned away. A device you add with a code never waits.")
                }
            }
        }
        .navigationTitle("Devices")
        // A device that asks to join shows up while this screen is open.
        .task {
            while !Task.isCancelled {
                await load()
                try? await Task.sleep(for: .seconds(5))
            }
        }
        .refreshable { await load() }
        .sheet(item: $adding) { code in AddDeviceSheet(code: code) { Task { await load() } } }
        .confirmationDialog(
            "Remove \(removing?.name ?? "this device")?",
            isPresented: Binding(get: { removing != nil }, set: { if !$0 { removing = nil } }),
            titleVisibility: .visible
        ) {
            Button("I no longer use it", role: .destructive) { remove(lost: false) }
            Button("It was lost or stolen", role: .destructive) { remove(lost: true) }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text("It can no longer reach your Sprite. For a lost one, joining through iCloud is switched off as well.")
        }
        .alert("Rename", isPresented: Binding(get: { renaming != nil }, set: { if !$0 { renaming = nil } })) {
            TextField("Name", text: $newName)
            Button("Save") { rename() }
            Button("Cancel", role: .cancel) {}
        }
    }

    /// A device that asked to join through iCloud and is not in yet.
    private func waitingRow(_ device: DeviceRow) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(device.name.isEmpty ? "A new device" : device.name).font(.headline)
            Text("Asks to join through iCloud. Allow it only if it is yours.")
                .font(.footnote).foregroundStyle(.secondary)
            HStack(spacing: 10) {
                Button("Allow") { answer(device, allow: true) }.buttonStyle(.borderedProminent)
                Button("Refuse", role: .destructive) { answer(device, allow: false) }.buttonStyle(.bordered)
            }
            .disabled(answering != nil)
        }
        .padding(.vertical, 4)
    }

    private func answer(_ device: DeviceRow, allow: Bool) {
        answering = device.id
        Task {
            do {
                if allow {
                    try await model.core { try $0.allowDevice(id: device.id) }
                } else {
                    try await model.core { try $0.refuseDevice(id: device.id) }
                }
                problem = nil
                await load()
            } catch {
                // Answered meanwhile on another device, or it waited too long.
                await load()
                problem = model.text(error)
            }
            answering = nil
            // The question about it leaves the dashboard as well.
            await model.loadOverview()
        }
    }

    private func ask(_ on: Bool) {
        Task {
            do {
                askFirst = try await model.core { try $0.setAskFirst(on: on) }
                problem = nil
            } catch { problem = model.text(error) }
        }
    }

    private func line(_ device: DeviceRow) -> String {
        var parts: [String] = []
        if device.this { parts.append("This device") }
        switch device.how {
        case "code": parts.append("Joined with a code")
        case "icloud": parts.append("Joined through iCloud")
        default: parts.append("Set the box up")
        }
        if !device.this && device.lastUsed > 0 {
            let when = Date(timeIntervalSince1970: TimeInterval(device.lastUsed))
            parts.append("last used \(when.formatted(.relative(presentation: .named)))")
        }
        return parts.joined(separator: " · ")
    }

    private func load() async {
        do {
            devices = try await model.core { try $0.devices() }
            carried = try await model.core { try $0.carriedOn() }
            problem = await readAskFirst()
        } catch { problem = model.text(error) }
    }

    /// Read the switch from the box. When that fails the last answer stays
    /// as it is and what went wrong is returned, so a hiccup never shows
    /// the switch as Off.
    private func readAskFirst() async -> String? {
        do {
            askFirst = try await model.core { try $0.askFirst() }
            return nil
        } catch {
            return "Could not read \"Ask me on another device first\" from your Sprite. \(model.text(error))"
        }
    }

    private func add() {
        Task {
            do { adding = try await model.core { try $0.addDevice() } } catch { problem = model.text(error) }
        }
    }

    private func remove(lost: Bool) {
        guard let device = removing else { return }
        removing = nil
        Task {
            do {
                try await model.core { try $0.removeDevice(id: device.id, lost: lost) }
                if lost { model.carryOff = true }
            } catch { problem = model.text(error) }
            await load()
        }
    }

    private func rename() {
        guard let device = renaming else { return }
        let name = newName.trimmingCharacters(in: .whitespacesAndNewlines)
        renaming = nil
        guard !name.isEmpty else { return }
        Task {
            do { try await model.core { try $0.renameDevice(id: device.id, name: name) } } catch { problem = model.text(error) }
            await load()
        }
    }

    private func carry(_ on: Bool) {
        Task {
            do {
                let now = try await model.core { try $0.carry(on: on) }
                model.carryOff = !on
                carried = now
                // Switching it on switches asking first on with it.
                let unread = await readAskFirst()
                // On was asked for and the box keeps another device's key
                // that has not reached this one.
                problem = on && !now ? "iCloud Keychain has not brought your Sprite to this device yet. Check that iCloud Keychain is on." : unread
            } catch { problem = model.text(error) }
        }
    }
}

extension JoinCodeRow: Identifiable {
    public var id: String { code }
}

/// The code for one more device, as a QR code and as text.
private struct AddDeviceSheet: View {
    let code: JoinCodeRow
    let done: () -> Void
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            VStack(spacing: 20) {
                if let image = qr(code.link) {
                    Image(uiImage: image)
                        .interpolation(.none).resizable().scaledToFit()
                        .frame(maxWidth: 240, maxHeight: 240)
                        .padding(12)
                        .background(Color.white, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
                        .accessibilityLabel("QR code for the new device")
                }
                Text(code.code).font(.title2.monospaced().weight(.semibold)).textSelection(.enabled)
                Text("Scan it with the new device, or type the code there. It works once, until \(Date(timeIntervalSince1970: TimeInterval(code.expiresAt)).formatted(date: .omitted, time: .shortened)).")
                    .font(.subheadline).foregroundStyle(.secondary).multilineTextAlignment(.center)
                Spacer()
            }
            .padding(24)
            .navigationTitle("Add a device")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { done(); dismiss() } } }
        }
    }

    private func qr(_ text: String) -> UIImage? {
        let filter = CIFilter.qrCodeGenerator()
        filter.message = Data(text.utf8)
        filter.correctionLevel = "M"
        guard let output = filter.outputImage?.transformed(by: CGAffineTransform(scaleX: 8, y: 8)),
              let cg = CIContext().createCGImage(output, from: output.extent) else { return nil }
        return UIImage(cgImage: cg)
    }
}
