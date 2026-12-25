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
    /// What went wrong, by what was being done. Each stays until the same
    /// thing next works, so the list reading itself again every few seconds
    /// does not wipe what a switch or an answer just said.
    @State private var problems: [Doing: String] = [:]
    /// Changes on their way to the box. While there is one, the reading
    /// every few seconds is skipped, and a reading that began before it
    /// does not put the old value back.
    @State private var sending = 0
    @State private var changes = 0
    @State private var adding: JoinCodeRow?
    @State private var removing: DeviceRow?
    @State private var renaming: DeviceRow?
    @State private var newName = ""

    var body: some View {
        List {
            ForEach(Doing.allCases.filter { problems[$0] != nil }, id: \.self) { what in
                Section { Label(problems[what] ?? "", systemImage: "exclamationmark.triangle.fill").font(.footnote) }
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
                    Toggle("Ask me on another device first", isOn: Binding(get: { askFirst ?? true }, set: { ask($0) }))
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
                if sending == 0 { await load() }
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
            // The app's own two buttons, one under the other, as on its other
            // questions. Each has a style of its own, so in a list row each
            // answers only a tap on itself and the row around them does nothing.
            VStack(spacing: 4) {
                Button("Allow") { answer(device, allow: true) }.buttonStyle(PrimaryButtonStyle())
                Button("Refuse", role: .destructive) { answer(device, allow: false) }.buttonStyle(SecondaryButtonStyle())
            }
            .padding(.top, 4)
            .disabled(answering != nil)
        }
        .padding(.vertical, 4)
    }

    /// Send one change to the box, then read the screen again. What went
    /// wrong is kept under `what` until the same thing works.
    private func change(_ what: Doing, _ work: @escaping @MainActor () async throws -> Void) {
        sending += 1
        changes += 1
        Task {
            do {
                try await work()
                problems[what] = nil
            } catch { problems[what] = model.text(error) }
            sending -= 1
            changes += 1
            await load()
        }
    }

    private func answer(_ device: DeviceRow, allow: Bool) {
        answering = device.id
        change(.answer) {
            // A refusal here may mean it was answered meanwhile on another
            // device, or waited too long: the list is read again either way.
            defer {
                answering = nil
                // The question about it leaves the dashboard as well.
                Task { await model.loadOverview() }
            }
            if allow {
                try await model.core { try $0.allowDevice(id: device.id) }
            } else {
                try await model.core { try $0.refuseDevice(id: device.id) }
            }
        }
    }

    private func ask(_ on: Bool) {
        change(.ask) {
            askFirst = try await model.core { try $0.setAskFirst(on: on) }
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
        let began = changes
        // What was read while a change was on its way may be the old value.
        var current: Bool { began == changes && sending == 0 }
        do {
            let list = try await model.core { try $0.devices() }
            let carries = try await model.core { try $0.carriedOn() }
            guard current else { return }
            devices = list
            carried = carries
            problems[.load] = nil
        } catch {
            if current { problems[.load] = model.text(error) }
            return
        }
        // Read the switch from the box. When that fails the last answer
        // stays as it is and what went wrong is said, so a hiccup never
        // shows the switch as Off.
        do {
            let asks = try await model.core { try $0.askFirst() }
            guard current else { return }
            askFirst = asks
            problems[.read] = nil
        } catch {
            if current { problems[.read] = "Could not read \"Ask me on another device first\" from your Sprite. \(model.text(error))" }
        }
    }

    private func add() {
        Task {
            do {
                adding = try await model.core { try $0.addDevice() }
                problems[.add] = nil
            } catch { problems[.add] = model.text(error) }
        }
    }

    private func remove(lost: Bool) {
        guard let device = removing else { return }
        removing = nil
        change(.remove) {
            try await model.core { try $0.removeDevice(id: device.id, lost: lost) }
            if lost { model.carryOff = true }
        }
    }

    private func rename() {
        guard let device = renaming else { return }
        let name = newName.trimmingCharacters(in: .whitespacesAndNewlines)
        renaming = nil
        guard !name.isEmpty else { return }
        change(.rename) {
            try await model.core { try $0.renameDevice(id: device.id, name: name) }
        }
    }

    private func carry(_ on: Bool) {
        change(.carry) {
            let now = try await model.core { try $0.carry(on: on) }
            model.carryOff = !on
            carried = now
            // On was asked for and the box keeps another device's key
            // that has not reached this one.
            if on && !now { throw NotCarried() }
            // Asking first is on unless it was switched off here before,
            // and stays as it was: the screen is read again once this is done.
        }
    }
}

/// The things this screen does, each with its own line for what went wrong.
private enum Doing: CaseIterable {
    case load, read, answer, ask, carry, add, remove, rename
}

private struct NotCarried: LocalizedError {
    var errorDescription: String? { "iCloud Keychain has not brought your Sprite to this device yet. Check that iCloud Keychain is on." }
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
