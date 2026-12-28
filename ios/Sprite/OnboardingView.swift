import SwiftUI

/// First run. Says what Sprite is and what the person needs, then pairs this
/// device with their box by QR code, pasted link, or typed address and code.
struct OnboardingView: View {
    @EnvironmentObject var model: AppModel

    enum Step: Int, CaseIterable { case welcome, how, ready, name, connect, typed, done, join, joinTyped, waiting, restore }

    @State private var step: Step = .welcome
    @State private var name = ""
    @State private var addr = ""
    @State private var code = ""
    @State private var boxKey: String?
    /// For filling a new box from a backup: its link, and what opens the backup.
    @State private var newBox: String?
    @State private var needsAddress = false
    @State private var keyId = ""
    @State private var storageKey = ""
    @State private var recoveryCode = ""
    @State private var busy = false
    @State private var problem: String?
    @State private var scanning = false
    /// The Sprite this person's iCloud Keychain carries, if any.
    @State private var carried: CarriedSprite?
    /// This device asked to join and was refused on another device, or
    /// nobody answered in time.
    @State private var turnedAway = false

    var body: some View {
        VStack(spacing: 0) {
            topBar
            Group {
                switch step {
                case .welcome: welcome
                case .how: how
                case .ready: ready
                case .name: nameStep
                case .connect: connect
                case .typed: typed
                case .done: done
                case .join: join
                case .joinTyped: joinTyped
                case .waiting: waiting
                case .restore: restore
                }
            }
            .transition(.opacity)
        }
        .animation(.easeInOut(duration: 0.2), value: step)
        .onChange(of: model.pendingLink, initial: true) { linkArrived() }
        .onChange(of: step) { problem = nil; linkArrived() }
        .task {
            carried = model.sprite.carriedSprite()
            // It asked before the app was closed, and still waits.
            if model.joinWaiting { step = .waiting }
        }
        #if !targetEnvironment(macCatalyst)
        .fullScreenCover(isPresented: $scanning) {
            ScanSheet { link in
                scanning = false
                pair(link: link)
            }
        }
        #endif
    }

    // MARK: Screens

    private var welcome: some View {
        Page {
            Image("Mark")
                .resizable().frame(width: 112, height: 112)
                .clipShape(RoundedRectangle(cornerRadius: 26, style: .continuous))
                .accessibilityHidden(true)
            Text("Your context, kept at home").font(.largeTitle.bold())
            Text("Sprite holds your notes, tasks and the things your assistants should know about you, on a box you own instead of someone else's cloud.")
                .font(.title3).foregroundStyle(.secondary)
            if busy { Working("Joining your Sprite\u{2026}") }
            if turnedAway {
                Problem("This device was not let in. It was refused on your other device, or nobody answered within ten minutes. You can ask again.")
            }
            if let problem { Problem(problem) }
        } actions: {
            if carried != nil {
                Button("Join my Sprite") {
                    turnedAway = false
                    run(where: carried?.addr) { try await model.joinCarried() }
                }
                    .buttonStyle(PrimaryButtonStyle()).disabled(busy)
                Button("Set up a new box") { step = .how }.buttonStyle(SecondaryButtonStyle()).disabled(busy)
            } else {
                Button("Get started") { step = .how }.buttonStyle(PrimaryButtonStyle())
                Button("I have Sprite on another device") { step = .join }.buttonStyle(SecondaryButtonStyle())
            }
        }
    }

    private var how: some View {
        Page {
            Text("How Sprite works").font(.largeTitle.bold())
            Point("shippingbox.fill", .spriteCream, "A box in your home",
                  "Your Sprite box stores everything, encrypted. It can be any computer that stays switched on.")
            Point("key.fill", .spriteAmber, "This device is the key",
                  "The box can't open your data on its own. Your phone unlocks it, so a stolen box gives nothing away.")
            Point("sparkles", .spriteSky, "Assistants, on your terms",
                  "Claude and other assistants reach your notes only through the box, only for what you allow, and every read and edit is logged.")
            Point("wifi.slash", .spriteCream, "Works without the box",
                  "Notes are saved on this device first and sync when the box is in reach.")
        } actions: {
            Button("Continue") { step = .ready }.buttonStyle(PrimaryButtonStyle())
        }
    }

    private var ready: some View {
        Page {
            Text("Before you pair").font(.largeTitle.bold())
            Text("Three things need to be true.").font(.title3).foregroundStyle(.secondary)
            Point("1.circle.fill", .spriteAmber, "Your box is running",
                  "Its log shows a QR code, a claim code and a box key. On the computer running it, use \u{201C}podman logs sprite\u{201D} or \u{201C}docker logs sprite\u{201D}.")
            Point("2.circle.fill", .spriteAmber, "You're on the same Wi-Fi",
                  "This device and the box need to share a network while you set up.")
            Point("3.circle.fill", .spriteAmber, "You allow local network access",
                  "iOS will ask whether Sprite may find devices on your network. Choose Allow, or Sprite can't reach the box.")
        } actions: {
            Button("My box is running") { step = .name }.buttonStyle(PrimaryButtonStyle())
            Button("Restore from a backup") { step = .restore }.buttonStyle(SecondaryButtonStyle())
            Link("I don't have a box yet", destination: URL(string: "https://github.com/contextsprite/hub")!)
                .buttonStyle(SecondaryButtonStyle())
        }
    }

    private var nameStep: some View {
        Page {
            SymbolTile(symbol: "person.fill", tint: .spriteSky, size: 56)
            Text("What should Sprite call you?").font(.largeTitle.bold())
            Text("Your box shows this name next to the notes and edits you make.")
                .font(.title3).foregroundStyle(.secondary)
            TextField("Your name", text: $name)
                .textContentType(.givenName)
                .submitLabel(.continue)
                .onSubmit { if !trimmedName.isEmpty { step = .connect } }
                .fieldStyle()
        } actions: {
            Button("Continue") { step = .connect }
                .buttonStyle(PrimaryButtonStyle())
                .disabled(trimmedName.isEmpty)
        }
    }

    private var connect: some View {
        Page {
            SymbolTile(symbol: "qrcode.viewfinder", tint: .spriteAmber, size: 56)
            Text("Connect to your box").font(.largeTitle.bold())
            Text("The QR code in the box's log carries its address, its claim code and its identity, so there is nothing to compare by hand.")
                .font(.title3).foregroundStyle(.secondary)
            if busy { Working("Pairing with your box\u{2026}") }
            if let problem { Problem(problem) }
        } actions: {
            #if !targetEnvironment(macCatalyst)
            if CodeScanner.supported {
                Button { scanning = true } label: { Label("Scan the QR code", systemImage: "camera.fill") }
                    .buttonStyle(PrimaryButtonStyle()).disabled(busy)
            }
            #endif
            HStack(spacing: 8) {
                Text("Have the link instead?").font(.subheadline).foregroundStyle(.secondary)
                PasteButton(payloadType: String.self) { strings in
                    if let link = strings.first { Task { @MainActor in pair(link: link) } }
                }
                .labelStyle(.titleAndIcon).buttonBorderShape(.capsule)
                .disabled(busy)
            }
            Button("Type the address and code") { step = .typed }
                .buttonStyle(SecondaryButtonStyle()).disabled(busy)
        }
    }

    private var typed: some View {
        Page {
            Text("Type it in").font(.largeTitle.bold())
            Text("Both are in your box's log, next to the QR code.")
                .font(.title3).foregroundStyle(.secondary)
            VStack(alignment: .leading, spacing: 6) {
                Text("Box address").font(.subheadline.weight(.medium))
                TextField("192.168.1.20:8443", text: $addr)
                    .textInputAutocapitalization(.never).autocorrectionDisabled().keyboardType(.URL)
                    .fieldStyle()
            }
            VStack(alignment: .leading, spacing: 6) {
                Text("Claim code").font(.subheadline.weight(.medium))
                TextField("K7QX-2MFD", text: $code)
                    .textInputAutocapitalization(.characters).autocorrectionDisabled()
                    .font(.body.monospaced())
                    .fieldStyle()
            }
            if let boxKey {
                VStack(alignment: .leading, spacing: 10) {
                    Label("Is this your box?", systemImage: "checkmark.shield.fill").font(.headline)
                    Text(boxKey).font(.title3.monospaced().weight(.semibold))
                    Text("Compare it with the box key in the log. If they differ, something else answered at that address. Don't pair.")
                        .font(.footnote)
                }
                .foregroundStyle(Color.spriteCream)
                .padding(16)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(Color.spriteNavy, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
            }
            if busy { Working(boxKey == nil ? "Looking for your box\u{2026}" : "Pairing with your box\u{2026}") }
            if let problem { Problem(problem) }
        } actions: {
            if boxKey == nil {
                Button("Find my box") { findBox() }
                    .buttonStyle(PrimaryButtonStyle())
                    .disabled(addr.trimmingCharacters(in: .whitespaces).isEmpty || code.trimmingCharacters(in: .whitespaces).isEmpty || busy)
            } else {
                Button("The key matches. Pair") { pairTyped() }
                    .buttonStyle(PrimaryButtonStyle()).disabled(busy)
                Button("It doesn't match") {
                    boxKey = nil
                    problem = "Good catch. Check the address in the box's log and try again."
                }
                .buttonStyle(SecondaryButtonStyle()).disabled(busy)
            }
        }
        .onChange(of: addr) { boxKey = nil }
    }

    /// The box before this one is gone. Only by link: the recovery code must
    /// reach the person's own new box and nothing else at that address.
    private var restore: some View {
        Page {
            Text("Restore from a backup").font(.largeTitle.bold())
            Text("Your new box takes over from the one before it, with everything the last backup held.")
                .font(.title3).foregroundStyle(.secondary)
            if newBox != nil {
                Label("New box found", systemImage: "checkmark.circle.fill").font(.headline)
            } else {
                #if !targetEnvironment(macCatalyst)
                if CodeScanner.supported {
                    Button { scanning = true } label: { Label("Scan the QR code in its log", systemImage: "camera.fill") }
                        .buttonStyle(SecondaryButtonStyle())
                }
                #endif
                HStack(spacing: 8) {
                    Text("Have the link instead?").font(.subheadline).foregroundStyle(.secondary)
                    PasteButton(payloadType: String.self) { strings in
                        if let link = strings.first { Task { @MainActor in pair(link: link) } }
                    }
                    .labelStyle(.titleAndIcon).buttonBorderShape(.capsule)
                }
            }
            if needsAddress {
                VStack(alignment: .leading, spacing: 6) {
                    Text("Box address").font(.subheadline.weight(.medium))
                    TextField("192.168.1.20:8443", text: $addr)
                        .textInputAutocapitalization(.never).autocorrectionDisabled().keyboardType(.URL)
                        .fieldStyle()
                }
            }
            VStack(alignment: .leading, spacing: 6) {
                Text("Recovery code").font(.subheadline.weight(.medium))
                TextField("Seven groups of four", text: $recoveryCode)
                    .textInputAutocapitalization(.characters).autocorrectionDisabled()
                    .font(.body.monospaced())
                    .fieldStyle()
            }
            VStack(alignment: .leading, spacing: 6) {
                Text("Backblaze key ID").font(.subheadline.weight(.medium))
                TextField("keyID", text: $keyId)
                    .textInputAutocapitalization(.never).autocorrectionDisabled()
                    .fieldStyle()
            }
            VStack(alignment: .leading, spacing: 6) {
                Text("Backblaze key").font(.subheadline.weight(.medium))
                SecureField("applicationKey", text: $storageKey).fieldStyle()
            }
            if busy { Working("Restoring your Sprite. This can take a few minutes\u{2026}") }
            if let problem { Problem(problem) }
        } actions: {
            Button("Restore") { restoreBox() }
                .buttonStyle(PrimaryButtonStyle())
                .disabled(busy || newBox == nil || recoveryCode.isEmpty || keyId.isEmpty || storageKey.isEmpty || (needsAddress && addr.isEmpty))
        }
    }

    private var join: some View {
        Page {
            SymbolTile(symbol: "qrcode.viewfinder", tint: .spriteAmber, size: 56)
            Text("Join your Sprite").font(.largeTitle.bold())
            Text("On a device that already has your Sprite, open Box, Devices and choose \u{201C}Add a device\u{201D}. It shows a QR code and a code.")
                .font(.title3).foregroundStyle(.secondary)
            if busy { Working("Joining your Sprite\u{2026}") }
            if let problem { Problem(problem) }
        } actions: {
            #if !targetEnvironment(macCatalyst)
            if CodeScanner.supported {
                Button { scanning = true } label: { Label("Scan the QR code", systemImage: "camera.fill") }
                    .buttonStyle(PrimaryButtonStyle()).disabled(busy)
            }
            #endif
            Button("Type the address and code") { step = .joinTyped }
                .buttonStyle(SecondaryButtonStyle()).disabled(busy)
        }
    }

    private var joinTyped: some View {
        Page {
            Text("Type it in").font(.largeTitle.bold())
            VStack(alignment: .leading, spacing: 6) {
                Text("Box address").font(.subheadline.weight(.medium))
                TextField("192.168.1.20:8443", text: $addr)
                    .textInputAutocapitalization(.never).autocorrectionDisabled().keyboardType(.URL)
                    .fieldStyle()
            }
            VStack(alignment: .leading, spacing: 6) {
                Text("Join code").font(.subheadline.weight(.medium))
                TextField("K7QX-2MFD-9PLA", text: $code)
                    .textInputAutocapitalization(.characters).autocorrectionDisabled()
                    .font(.body.monospaced())
                    .fieldStyle()
            }
            if busy { Working("Joining your Sprite\u{2026}") }
            if let problem { Problem(problem) }
        } actions: {
            Button("Join") {
                let addr = fullAddress
                let code = code.trimmingCharacters(in: .whitespaces)
                run(where: addr) { try await model.join(addr: addr, code: code) }
            }
            .buttonStyle(PrimaryButtonStyle())
            .disabled(addr.trimmingCharacters(in: .whitespaces).isEmpty || code.trimmingCharacters(in: .whitespaces).isEmpty || busy)
        }
    }

    /// "Ask me on another device first" is on: this device is not in until
    /// one that is says so.
    private var waiting: some View {
        Page {
            SymbolTile(symbol: "hourglass", tint: .spriteAmber, size: 56)
            Text("Waiting for your other device").font(.largeTitle.bold())
            Text("Open Sprite on a device that already has it. It asks \u{201C}Allow a new device?\u{201D} Choose Allow there, and this device carries on by itself.")
                .font(.title3).foregroundStyle(.secondary)
            Text("Nothing of yours reaches this device until then. If nobody answers within ten minutes, it stops waiting and you can ask again.")
                .font(.subheadline).foregroundStyle(.secondary)
            Working("Waiting to be allowed\u{2026}")
            if let problem { Problem(problem) }
        } actions: {
            Button("Use a code instead") { step = .join }.buttonStyle(SecondaryButtonStyle())
            Button("Stop waiting") {
                Task {
                    await model.stopWaiting()
                    step = .welcome
                }
            }
            .buttonStyle(SecondaryButtonStyle())
        }
        .task { await waitToBeAllowed() }
    }

    /// Ask the box every few seconds whether this device was allowed. It
    /// stops when the screen is left.
    private func waitToBeAllowed() async {
        while !Task.isCancelled, model.joinWaiting {
            do {
                switch try await model.joinWait() {
                case .joined, .locked:
                    step = .done
                    return
                case .turnedAway:
                    turnedAway = true
                    step = .welcome
                    return
                case .waiting:
                    problem = nil
                }
            } catch {
                problem = explain(error, addr: carried?.addr)
            }
            try? await Task.sleep(for: .seconds(3))
        }
    }

    /// What the last screen says about unlocking, which is on without a tap.
    private var unlockPoint: String {
        #if targetEnvironment(macCatalyst)
        return "A box that restarts is locked until one of your devices unlocks it. Open Sprite here to do that."
        #else
        if !model.backgroundUnlock {
            return "A box that restarts is locked until one of your devices unlocks it. On this one that is switched off: open Sprite to unlock, or switch it on under Box."
        }
        if model.notificationsDenied {
            return "A box that restarts is locked until one of your devices unlocks it. Notifications for Sprite are off, so this device can't be woken: open Sprite to unlock, or allow notifications in Settings."
        }
        return "A box that restarts is locked until one of your devices unlocks it. This one does that by itself: the box wakes it with a notification that carries no content. You can switch that off under Box."
        #endif
    }

    private var done: some View {
        Page {
            SymbolTile(symbol: "checkmark", tint: .spriteAmber, size: 72)
            Text("You're paired").font(.largeTitle.bold())
            Text("This device now holds the key to your Sprite.")
                .font(.title3).foregroundStyle(.secondary)
            Point("lock.open.fill", .spriteAmber, "It unlocks your box",
                  unlockPoint)
            Point("arrow.triangle.2.circlepath", .spriteSky, "Notes sync on their own",
                  "Write here, even away from home. Changes reach the box when it is in reach.")
            Point("sparkles", .spriteCream, "Assistants edit alongside you",
                  "When an assistant you've connected changes a note, the edit appears here and merges with yours.")
        } actions: {
            Button("Write your first note") { model.justPaired = false }.buttonStyle(PrimaryButtonStyle())
        }
    }

    // MARK: Chrome

    private var topBar: some View {
        HStack {
            Button { back() } label: {
                Image(systemName: "chevron.left").font(.body.weight(.semibold)).frame(width: 44, height: 44)
            }
            .opacity(canGoBack ? 1 : 0).disabled(!canGoBack)
            .accessibilityLabel("Back")
            Spacer()
            HStack(spacing: 6) {
                ForEach(0..<5, id: \.self) { i in
                    Capsule()
                        .fill(i <= progress ? Color.spriteAmber : Color.primary.opacity(0.15))
                        .frame(width: i == progress ? 22 : 8, height: 8)
                }
            }
            .accessibilityElement().accessibilityLabel("Step \(progress + 1) of 5")
            Spacer()
            Color.clear.frame(width: 44, height: 44)
        }
        .padding(.horizontal, 12)
        .opacity(step == .done ? 0 : 1)
    }

    /// Typing and scanning are the same step as far as the dots go.
    private var progress: Int {
        switch step {
        case .welcome: return 0
        case .how: return 1
        case .ready: return 2
        case .name: return 3
        case .connect, .typed, .done: return 4
        case .join, .joinTyped, .waiting, .restore: return 4
        }
    }

    private var canGoBack: Bool { step != .welcome && step != .done && step != .waiting && !busy }

    private func back() {
        switch step {
        case .typed: step = .connect
        case .join: step = model.joinWaiting ? .waiting : .welcome
        case .joinTyped: step = .join
        case .restore: step = .ready
        default: if let previous = Step(rawValue: step.rawValue - 1) { step = previous }
        }
    }

    // MARK: Pairing

    private var trimmedName: String { name.trimmingCharacters(in: .whitespacesAndNewlines) }

    /// A `sprite://` link opened from outside the app. It waits until we know
    /// the person's name, then pairs.
    private func linkArrived() {
        guard let link = model.pendingLink, !busy else { return }
        // Joining needs no name, so a join link is used wherever it arrives.
        if step == .connect || step == .typed || step == .restore || (link.hasPrefix("sprite://join") && step != .done) {
            model.pendingLink = nil
            pair(link: link)
        }
    }

    private func pair(link: String) {
        let link = link.trimmingCharacters(in: .whitespacesAndNewlines)
        guard link.hasPrefix("sprite://") else {
            problem = "That isn't a Sprite link. It should start with sprite://claim."
            return
        }
        if link.hasPrefix("sprite://join") {
            run(where: nil) { try await model.join(link: link) }
            return
        }
        if step == .restore {
            problem = nil
            do {
                needsAddress = try !model.sprite.linkHasAddress(link: link)
                newBox = link
            } catch { problem = explain(error, addr: nil) }
            return
        }
        guard step == .connect || step == .typed else {
            problem = "That is the code of a new box. Choose Back, then Get started, to set it up."
            return
        }
        let name = trimmedName
        run(where: nil) { try await model.claim(link: link, name: name) }
    }

    private func restoreBox() {
        guard let newBox else { return }
        let (addr, recoveryCode, keyId, storageKey) = (needsAddress ? fullAddress : nil, recoveryCode, keyId, storageKey)
        run(where: addr) {
            try await model.restore(link: newBox, addr: addr, recoveryCode: recoveryCode, keyId: keyId, key: storageKey)
        }
    }

    private func findBox() {
        let addr = fullAddress
        run(where: addr) {
            boxKey = try await model.core { try $0.boxKeyAt(addr: addr) }
        }
    }

    private func pairTyped() {
        let addr = fullAddress
        let code = code.trimmingCharacters(in: .whitespaces).uppercased()
        let name = trimmedName
        run(where: addr) { try await model.claim(addr: addr, code: code, name: name) }
    }

    /// The address as typed, without a scheme, with the usual port if none was given.
    private var fullAddress: String {
        var a = addr.trimmingCharacters(in: .whitespacesAndNewlines)
        for scheme in ["https://", "http://"] where a.hasPrefix(scheme) { a.removeFirst(scheme.count) }
        if a.hasSuffix("/") { a.removeLast() }
        return a.contains(":") ? a : a + ":8443"
    }

    private func run(where addr: String?, _ work: @escaping () async throws -> Void) {
        busy = true
        problem = nil
        Task {
            do {
                try await work()
                if model.justPaired { step = .done } else if model.joinWaiting { step = .waiting }
            } catch {
                problem = explain(error, addr: addr)
            }
            busy = false
        }
    }

    private func explain(_ error: Error, addr: String?) -> String {
        switch error as? SpriteError {
        case .Offline:
            let place = addr.map { "a box at \($0)" } ?? "your box"
            return "Sprite couldn't reach \(place). Check that it is running, that this device is on the same Wi-Fi, and that Sprite is allowed under Settings, Privacy & Security, Local Network."
        case .Refused(let reason), .Invalid(let reason):
            return reason
        case .some(let other):
            return other.text
        case nil:
            return error.localizedDescription
        }
    }
}

// MARK: Pieces

/// One setup screen: content that scrolls, actions pinned to the bottom.
private struct Page<Content: View, Actions: View>: View {
    @ViewBuilder var content: () -> Content
    @ViewBuilder var actions: () -> Actions

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 20) { content() }
                .frame(maxWidth: 520, alignment: .leading)
                .padding(.horizontal, 24).padding(.top, 12).padding(.bottom, 24)
                .frame(maxWidth: .infinity)
        }
        .scrollDismissesKeyboard(.interactively)
        .safeAreaInset(edge: .bottom) {
            VStack(spacing: 10) { actions() }
                .frame(maxWidth: 520)
                .padding(.horizontal, 24).padding(.top, 12).padding(.bottom, 12)
                .frame(maxWidth: .infinity)
                .background(.background)
        }
    }
}

/// A coloured symbol with a heading and a sentence or two.
private struct Point: View {
    let symbol: String
    let tint: Color
    let title: String
    let text: String

    init(_ symbol: String, _ tint: Color, _ title: String, _ text: String) {
        self.symbol = symbol; self.tint = tint; self.title = title; self.text = text
    }

    var body: some View {
        HStack(alignment: .top, spacing: 14) {
            SymbolTile(symbol: symbol, tint: tint)
            VStack(alignment: .leading, spacing: 3) {
                Text(title).font(.headline)
                Text(text).font(.subheadline).foregroundStyle(.secondary)
            }
        }
        .accessibilityElement(children: .combine)
    }
}

private struct Working: View {
    let text: String
    init(_ text: String) { self.text = text }

    var body: some View {
        HStack(spacing: 10) {
            ProgressView()
            Text(text).font(.subheadline)
        }
    }
}

private struct Problem: View {
    let text: String
    init(_ text: String) { self.text = text }

    var body: some View {
        Label(text, systemImage: "exclamationmark.triangle.fill")
            .font(.subheadline)
            .padding(14)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Color.spriteAmber.opacity(0.22), in: RoundedRectangle(cornerRadius: 14, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).stroke(Color.spriteAmber))
    }
}

private extension View {
    /// A roomy text field outlined in the icon's navy.
    func fieldStyle() -> some View {
        self
            .padding(.horizontal, 14).frame(minHeight: 50)
            .background(Color.spriteSky.opacity(0.18), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).stroke(Color.spriteSky))
    }
}
