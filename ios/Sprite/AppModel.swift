import Foundation
import SwiftUI
import UserNotifications

/// The app's one long-lived object. Every call into the core blocks on disk
/// or the network, so all of them run on `work`, never on the main thread.
@MainActor
final class AppModel: ObservableObject {
    @Published var paired = false
    /// This device asked to join through iCloud and waits for one of the
    /// person's other devices to allow it.
    @Published var joinWaiting = false
    /// True from a successful claim until setup's last screen is dismissed.
    @Published var justPaired = false
    @Published var notes: [NoteRow] = []
    @Published var locked = false
    @Published var offline = false
    @Published var message: String?
    @Published var pendingLink: String?
    /// True while the Assistants sheet should be up; a `sprite://approve`
    /// link from a sign-in page sets it.
    @Published var showAssistants = false
    /// Set by that link too: go straight to the screen where requests appear.
    @Published var approving = false
    @Published var dashboardID = UUID()
    @Published var boxPath: [BoxPage] = []
    @Published var showBox = false
    @Published var showUpdates = false
    /// What the box says about a newer version of itself.
    @Published var boxUpdate: UpdateInfo?
    /// The tab showing: 0 Today, 2 Mind, 4 the conversation, 1 the box.
    @Published var tab = 4
    /// Settings is a sheet over whatever is showing; these are the pages
    /// open in it, so other screens can lead into one.
    @Published var showSettings = false
    @Published var settingsPath = NavigationPath()
    /// The pages open on the Box tab.
    @Published var boxPages: [BoxPlace] = []
    @Published var chatPath = NavigationPath()
    /// The conversation on the Sprite tab.
    @Published var chat = OpenChat()
    /// Something is written there and not sent: it is not left for another.
    var drafting = false
    /// The person is saying something went wrong: the sheet for it is up.
    @Published var reporting: ProblemDraft?
    /// Every conversation the box keeps, archived ones too.
    @Published var threads: [ThreadRow] = []
    /// The views the person can open, and the one that is open.
    @Published var views: [ViewRow] = []
    /// The reminders and chores still to do.
    @Published var todo: [TodoRow] = []
    @Published var goals: [GoalRow] = []
    /// What is on Sprite's mind; nil on a box from before it kept that.
    @Published var mind: MindPage?
    /// What was answered or put away today; empty on a box from before it kept that.
    private var doneToday: [DoneRow] = []
    /// What there is to decide on Today, and what came of it.
    @Published private(set) var desk = Desk()
    private var deskTask: Task<Void, Never>?
    /// The box has said once what there is today.
    @Published private(set) var todayLoaded = false
    /// What the person said on a card on Mind since the app started, by its id.
    @Published var toldOnMind: [String: String] = [:]
    /// A few words that go away by themselves.
    @Published var toast: Toast?
    /// Something just put away or off, while that can still be undone.
    @Published var leaving: Leaving?
    private var leavingTask: Task<Void, Never>?

    struct Leaving: Equatable {
        let thing: Ask
        /// Back tomorrow; otherwise it is put away.
        let later: Bool
    }

    struct Toast {
        let id = UUID()
        let text: String
        var undo: (() async -> Void)?
    }

    /// The conversation that is open. A new one has no thread until
    /// something is said in it; the key tells one visit from another.
    struct OpenChat: Identifiable {
        var key = UUID()
        var id: UUID { key }
        var thread: String?
        var title = ""
    }

    /// A conversation opened from a card, over the page the card is on.
    @Published var over: OpenChat?

    @Published var shownView: ViewLink?
    /// The kinds of source this box has, and the ones this person set up.
    @Published var plugins: [ConnectorRow] = []
    /// What the box's index of plugins offers, and why it couldn't be read.
    @Published var offers: [PluginOfferRow] = []
    @Published var offersProblem = ""
    /// The model the box may ask, if it was given a key.
    @Published var modelInfo: ModelRow?
    /// Which voice answers a call; nil on a box from before there was a choice.
    @Published var voiceInfo: VoiceRow?
    /// The ids of plugins being installed right now.
    @Published var installing: Set<String> = []
    @Published var sources: [SourceRow] = []
    @Published var assistants: [AssistantRow] = []
    @Published var activity: [AccessRow] = []
    @Published var showApprovals = false
    @Published var workflows: [WorkflowRow] = []
    /// The workflows that come with the box and are not on yet.
    @Published var ready: [ReadyRow] = []
    /// The latest things the box told this person, newest first.
    @Published var notices: [NoticeRow] = []
    @Published var cards: [CardRow] = []
    /// A workflow tells this person things, so this phone takes pushes for
    /// them, whether or not it also unlocks the box.
    @Published var takesNotices = UserDefaults.standard.bool(forKey: "takesNotices") {
        didSet { UserDefaults.standard.set(takesNotices, forKey: "takesNotices") }
    }
    /// What assistants asked to do, waiting ones first.
    @Published var approvals: [ApprovalRow] = []
    var waitingApprovals: Int { approvals.filter { $0.state == "waiting" }.count }
    /// Workflows an assistant wrote that wait for the person's yes.
    var waitingWorkflows: Int { workflows.filter(\.waiting).count }
    /// This device unlocks the box by itself after a restart. On unless the
    /// person switched it off: a device that never chose has nothing stored
    /// and gets on, and an explicit off stays off.
    @Published var backgroundUnlock = AppModel.unlocksUnlessOff {
        didSet { UserDefaults.standard.set(backgroundUnlock, forKey: "backgroundUnlock") }
    }
    private nonisolated static var unlocksUnlessOff: Bool {
        #if targetEnvironment(macCatalyst)
        // The Mac build has no switch for it and is not woken yet.
        return false
        #else
        return UserDefaults.standard.object(forKey: "backgroundUnlock") as? Bool ?? true
        #endif
    }
    /// The person switched "Carry my Sprite in iCloud" off, or it was
    /// switched off for a lost device: do not switch it back on unasked.
    @Published var carryOff = UserDefaults.standard.bool(forKey: "carryOff") {
        didSet { UserDefaults.standard.set(carryOff, forKey: "carryOff") }
    }
    private var carryChecked = false
    /// They chose that, but notifications for Sprite are switched off.
    @Published var notificationsDenied = false
    private var leaseRenewed: Date?
    private var pushToken: String?

    let sprite: Sprite
    let browser: BrowserController
    /// Sends this phone's position to the box, when the person turned that on.
    let location: LocationFeeder
    /// Sends summaries from Apple Health to the box, when the person turned that on.
    let health: HealthFeeder
    private let work = DispatchQueue(label: "sprite.core", qos: .userInitiated)
    private var watching = false

    init() {
        sprite = Core.shared
        browser = BrowserController(sprite: Core.shared)
        location = LocationFeeder(sprite: sprite)
        health = HealthFeeder(sprite: sprite)
        paired = sprite.isPaired()
        joinWaiting = sprite.joinWaiting()
        notes = sprite.notes()
        if paired { startWatching() }
        NotificationCenter.default.addObserver(forName: .spritePushToken, object: nil, queue: .main) { [weak self] note in
            let token = note.object as? String
            Task { @MainActor in await self?.gotPushToken(token) }
        }
        // The token can change between launches; ask for it each time.
        // A phone that had the app before unlocking by itself was the rule
        // is asked for notifications here, once: iOS asks only while the
        // person has not answered.
        if paired && (backgroundUnlock || takesNotices) { Task { await registerForPushes(asking: backgroundUnlock) } }
    }

    // MARK: Unlocking by itself after a restart

    /// Ask for notifications if need be, then let this phone hold a lease.
    func enableBackgroundUnlock() async {
        backgroundUnlock = true
        await registerForPushes(asking: true)
        leaseRenewed = nil
        await keepLease()
    }

    /// A workflow that tells the person something was saved: ask for
    /// notifications if need be, and give the box this phone's push token.
    func enableNotices() async {
        takesNotices = true
        await registerForPushes(asking: true)
    }

    func disableBackgroundUnlock() async {
        backgroundUnlock = false
        await dropLease()
    }

    /// Give the lease up, here and on the box. The person's choice stays as it is.
    private func dropLease() async {
        notificationsDenied = false
        leaseRenewed = nil
        do {
            try await core { try $0.leaseDrop() }
            // Workflows may still have things to tell this phone.
            if !takesNotices { try await core { try $0.setPushToken(platform: "apns", token: "", sandbox: false) } }
        } catch SpriteError.Offline {
            // The lease is already gone from this phone, which is what counts.
        } catch SpriteError.Locked {
        } catch { show(error) }
    }

    private func registerForPushes(asking: Bool) async {
        let center = UNUserNotificationCenter.current()
        var granted = await center.notificationSettings().authorizationStatus == .authorized
        if !granted && asking {
            granted = (try? await center.requestAuthorization(options: [.alert, .sound])) ?? false
        }
        notificationsDenied = !granted
        if granted { UIApplication.shared.registerForRemoteNotifications() }
    }

    private func gotPushToken(_ token: String?) async {
        guard let token, backgroundUnlock || takesNotices else { return }
        pushToken = token
        await sendPushToken()
    }

    private func sendPushToken() async {
        guard let token = pushToken else { return }
        #if DEBUG
        let sandbox = true
        #else
        let sandbox = false
        #endif
        if (try? await core({ try $0.setPushToken(platform: "apns", token: token, sandbox: sandbox) })) != nil {
            pushToken = nil
        }
    }

    /// Whenever the app finds the box open: renew the lease with a new key,
    /// at most once an hour.
    private func keepLease() async {
        guard paired, backgroundUnlock, !locked, !offline else { return }
        if let last = leaseRenewed, Date().timeIntervalSince(last) < 3600 { return }
        await sendPushToken()
        if (try? await core({ try $0.leaseRenew() })) != nil { leaseRenewed = Date() }
    }

    func forgetBox() async {
        // Unpairing is not switching it off: the next box gets a lease again.
        if backgroundUnlock { await dropLease() }
        location.stop()
        health.stop()
        do { try await core { try $0.forget() } } catch { show(error) }
        paired = false
        joinWaiting = false
        justPaired = false
        locked = false
        offline = false
        notes = []
    }

    /// Run a core call off the main thread.
    func core<T: Sendable>(_ body: @escaping @Sendable (Sprite) throws -> T) async throws -> T {
        let sprite = self.sprite
        return try await withCheckedThrowingContinuation { done in
            work.async { done.resume(with: Result { try body(sprite) }) }
        }
    }

    /// Run a core call that waits on the box, perhaps for a long while,
    /// beside the others: on `work` it would hold every other call up
    /// until the box answers.
    func coreWaiting<T: Sendable>(_ body: @escaping @Sendable (Sprite) throws -> T) async throws -> T {
        let sprite = self.sprite
        return try await withCheckedThrowingContinuation { done in
            DispatchQueue.global(qos: .utility).async { done.resume(with: Result { try body(sprite) }) }
        }
    }

    func claim(link: String, name: String) async throws {
        let device = UIDevice.current.name
        try await core { try $0.claimWithLink(link: link, addr: nil, personName: name, deviceName: device) }
        await didPair()
    }

    func claim(addr: String, code: String, name: String) async throws {
        let device = UIDevice.current.name
        try await core { try $0.claimWithCode(addr: addr, code: code, personName: name, deviceName: device) }
        await didPair()
    }

    /// Fill a new box from a backup of the one before it. Beside the other
    /// calls: fetching and opening the backup can take minutes.
    func restore(link: String, addr: String?, recoveryCode: String, keyId: String, key: String) async throws {
        let device = UIDevice.current.name
        // The box goes on when the screen locks, but the person is watching.
        UIApplication.shared.isIdleTimerDisabled = true
        defer { UIApplication.shared.isIdleTimerDisabled = false }
        _ = try await coreWaiting {
            try $0.restoreWithLink(link: link, addr: addr, recoveryCode: recoveryCode, keyId: keyId, key: key, deviceName: device)
        }
        await didPair()
    }

    /// Join a Sprite this person already has, with the code or QR code a
    /// device that is in shows under Devices.
    func join(link: String) async throws {
        let device = UIDevice.current.name
        try await core { try $0.joinWithLink(link: link, addr: nil, deviceName: device) }
        await didPair()
    }

    func join(addr: String, code: String) async throws {
        let device = UIDevice.current.name
        try await core { try $0.joinWithCode(addr: addr, code: code, deviceName: device) }
        await didPair()
    }

    /// Join the Sprite that iCloud Keychain carries.
    func joinCarried() async throws {
        let device = UIDevice.current.name
        try await core { try $0.joinCarried(deviceName: device) }
        // "Ask me on another device first" is on: not in yet.
        if sprite.joinWaiting() {
            joinWaiting = true
            return
        }
        await didPair()
    }

    /// Ask the box where this device stands while it waits to be allowed.
    /// Allowed, it is paired from here on; turned away, it has forgotten the box.
    func joinWait() async throws -> JoinWait {
        let state = try await core { try $0.joinWait() }
        switch state {
        case .joined, .locked: await didPair()
        case .turnedAway: joinWaiting = false
        case .waiting: break
        }
        return state
    }

    /// The person gave up waiting to be allowed.
    func stopWaiting() async {
        _ = try? await core { try $0.forget() }
        joinWaiting = false
    }

    private func didPair() async {
        joinWaiting = false
        justPaired = true
        paired = true
        // The lease is made here, with no extra tap: the box is open.
        leaseRenewed = nil
        await refresh()
        startWatching()
        // Notifications are what wake this device. Asked once, over the
        // last screen of setup, which says what they are for.
        if backgroundUnlock { Task { await registerForPushes(asking: true) } }
    }

    /// Once per launch: take the keys a device that joined a locked box
    /// still waits for, and put the person key in iCloud Keychain unless
    /// that was switched off.
    private func settleDevice() async {
        if sprite.needsKeys() { _ = try? await core { try $0.status() } }
        guard !carryChecked, !carryOff, !sprite.needsKeys() else { return }
        // Once per launch, whatever the answer: an older box has no such thing.
        carryChecked = true
        _ = try? await core { try $0.carry(on: true) }
    }

    func newNote(_ text: String) async -> String? {
        do {
            let id = try await core { try $0.createNote(text: text) }
            notes = sprite.notes()
            await refresh()
            return id
        } catch { show(error); return nil }
    }

    /// Take a note off the lists, or put it back.
    func archive(note id: String, _ archived: Bool = true) async {
        do { try await core { try $0.archiveNote(id: id, archived: archived) } } catch { show(error) }
        notes = sprite.notes()
    }

    /// Sync with the box. Offline and locked are states, not errors: notes
    /// stay usable and sync later.
    func refresh() async {
        do {
            await settleDevice()
            _ = try await core { try $0.sync() }
            offline = false
            locked = false
            await keepLease()
            await loadApprovals()
        } catch SpriteError.Locked {
            locked = true
        } catch SpriteError.Offline {
            offline = true
        } catch { show(error) }
        notes = sprite.notes()
    }

    func unlock() async {
        do {
            try await core { try $0.unlock() }
            locked = false
            await refresh()
        } catch { show(error) }
    }

    /// While the app is open, wait on the box's change feed so an agent's
    /// edit shows up without pulling to refresh.
    private func startWatching() {
        guard !watching else { return }
        watching = true
        let sprite = self.sprite
        Task.detached(priority: .utility) { [weak self] in
            while true {
                do {
                    let changed = try sprite.waitForChanges(seconds: 50)
                    if !changed.isEmpty {
                        await MainActor.run {
                            self?.notes = sprite.notes()
                            NotificationCenter.default.post(name: .spriteNotesChanged, object: changed)
                        }
                    }
                    // The box also stirs when an assistant asks for something.
                    if let asks = try? sprite.approvals() {
                        await MainActor.run {
                            self?.approvals = asks
                            self?.lookAgain()
                        }
                    }
                } catch {
                    try? await Task.sleep(for: .seconds(5))
                }
            }
        }
    }

    func loadApprovals() async {
        if let asks = try? await core({ try $0.approvals() }) { approvals = asks }
        lookAgain()
    }

    /// The installed plugins the box's index has a newer version of.
    var pluginUpdates: [PluginOfferRow] {
        offers.filter { !$0.installed.isEmpty && !$0.available.isEmpty && $0.available != $0.installed }
    }

    /// How many things have a newer version: the box itself and its plugins.
    var updateCount: Int {
        pluginUpdates.count + (boxUpdate?.canUpdate == true && boxUpdate?.available != nil ? 1 : 0)
    }

    /// Have the box install a plugin from its index, or update it.
    func install(_ plugin: String) async {
        installing.insert(plugin)
        do { try await core { try $0.installPlugin(id: plugin) } } catch { show(error) }
        installing.remove(plugin)
        await loadOverview()
    }

    /// Answer a run: yes or no to its question, or a word its message offered.
    func reply(run: String, word: String) async {
        do { try await send(word, to: run) } catch { show(error) }
        await loadOverview()
    }

    private func send(_ word: String, to run: String) async throws {
        if run.hasPrefix(NoticeDestination.deviceRun) {
            // "Allow a new device?" is answered to the device, not to a run.
            let id = String(run.dropFirst(NoticeDestination.deviceRun.count))
            // Only these two words answer it; any other is ignored, as
            // the notification's buttons are in the core.
            switch word {
            case "allow": try await core { try $0.allowDevice(id: id) }
            case "refuse": try await core { try $0.refuseDevice(id: id) }
            default: return
            }
        } else {
            _ = try await core { try $0.replyRun(run: run, word: word) }
        }
    }

    /// The zone this phone last told the box it is in, in minutes east of UTC.
    private var zoneSent: Int32?

    /// Tell the box what "every day at 09:00" means here. Sent again when
    /// the clocks change or the person travels.
    private func sendZone() async {
        let minutes = Int32(TimeZone.current.secondsFromGMT() / 60)
        guard zoneSent != minutes else { return }
        if (try? await core({ try $0.setZone(utcOffsetMin: minutes) })) != nil { zoneSent = minutes }
    }

    func setWorkflow(_ id: String, on: Bool) async {
        do { _ = try await core { try $0.enableWorkflow(id: id, enabled: on) } } catch { show(error) }
        await loadOverview()
    }

    /// The item types this person's sources bring in: what a workflow can start from.
    var itemKinds: [String] {
        let mine = Set(sources.map(\.connector))
        var seen: [String] = []
        for plugin in plugins where mine.contains(plugin.id) {
            // A named place is a setting, not something that happens.
            // Of health, a workflow reads only what is shared.
            let open = plugin.id == "health" ? sources.filter { $0.connector == "health" }.flatMap(\.shared) : plugin.writes
            for kind in open where kind != "place" && !seen.contains(kind) { seen.append(kind) }
        }
        return seen
    }

    /// Switch every account of a plugin on or off.
    func setPlugin(_ connector: String, on: Bool) async {
        for source in sources where source.connector == connector && source.paused == on {
            do { _ = try await core { try $0.pauseSource(id: source.id, paused: !on) } } catch { show(error) }
            // Off means this phone stops watching where it is, too.
            if connector == "location" { if on { location.start(source: source.id) } else { location.stop() } }
            if connector == "health" {
                if !on { health.stop() } else if HealthFeeder.available {
                    do { try await health.start(source: source.id) } catch { show(error) }
                }
            }
        }
        await loadOverview()
    }

    /// What the Dashboard and Settings show. Quiet when the box is out of reach.
    /// Whether the box answers at all. Asked from every screen, so that
    /// one out of reach is seen wherever the app was opened.
    func reach() async {
        do {
            let status = try await core { try $0.status() }
            locked = status.state == .locked
            if offline {
                offline = false
                await refresh()
            }
        } catch SpriteError.Offline {
            offline = true
        } catch {}
    }

    func loadOverview() async {
        await reach()
        // Out of reach, the rest would only wait for nothing, one after the other.
        guard !offline else { return }
        if let list = try? await core({ try $0.connectors() }) { plugins = list }
        if let found = try? await core({ try $0.pluginOffers() }) { offers = found.plugins; offersProblem = found.problem }
        if let state = try? await core({ try $0.updateState() }) { boxUpdate = state }
        if let list = try? await core({ try $0.sources() }) { sources = list }
        if let found = try? await core({ try $0.model() }) { modelInfo = found }
        voiceInfo = try? await core({ try $0.voice() })
        if let list = try? await core({ try $0.assistants() }) { assistants = list.filter { !$0.revoked } }
        if let list = try? await core({ try $0.accessLog(limit: 8) }) { activity = list }
        if let list = try? await core({ try $0.readyWorkflows() }) { ready = list }
        await loadToday()
        if let list = try? await core({ try $0.views() }) { views = list }
        if let list = try? await core({ try $0.todo() }) { todo = list }
        await CalendarKeeper.shared.run(self)
        if let list = try? await core({ try $0.goals() }) { goals = list }
        await sendZone()
        // Places named from chat are watched from here on.
        await location.loadPlaces()
        location.flush()
        // Not waited for: the first time it reads three months.
        Task { await health.sendIfDue() }
    }

    func show(_ error: Error) {
        message = text(error)
    }

    func text(_ error: Error) -> String {
        (error as? SpriteError)?.text ?? error.localizedDescription
    }

    /// Switch on workflows that come with the box.
    func turnOn(ready ids: [String]) async {
        do {
            for id in ids { try await core { try $0.turnOnReady(id: id) } }
        } catch { show(error) }
        await loadOverview()
    }

    // MARK: Today and Mind

    /// What Today and Mind are made of, and nothing else, so that what
    /// came of an answer shows soon.
    func loadToday() async {
        if let list = try? await core({ try $0.workflows() }) { workflows = list }
        if let list = try? await core({ try $0.notices(limit: 20) }) { notices = list }
        if let list = try? await core({ try $0.cards() }) { cards = list }
        if let list = try? await core({ try $0.approvals() }) { approvals = list }
        if let list = try? await core({ try $0.doneToday() }) { doneToday = list }
        if let page = try? await core({ try $0.mind() }), page != mind { mind = page }
        if !offline && !locked { todayLoaded = true }
        lookAgain()
    }

    /// Work out again what there is to decide and what is done. A card
    /// that has said what came of it moves a moment later.
    private func lookAgain() {
        deskTask?.cancel()
        desk.look(at: Desk.Page(mind: mind, done: doneToday, approvals: approvals, workflows: workflows, cards: cards, notices: notices, leaving: leaving?.thing.id), now: .now)
        guard let next = desk.nextLook else { return }
        deskTask = Task {
            guard (try? await Task.sleep(for: .seconds(max(0, next.timeIntervalSinceNow) + 0.05))) != nil else { return }
            withAnimation(.snappy) { lookAgain() }
        }
    }

    /// The notices that ask nothing and have no card of their own.
    var told: [NoticeRow] {
        let shown = Set(cards.map(\.run).filter { !$0.isEmpty })
        return notices.filter { ($0.run.isEmpty || $0.choices.isEmpty) && !shown.contains($0.run) }
    }

    /// The person's word on a card. What comes of it shows on the card;
    /// an error means the word did not arrive.
    func answer(_ ask: Ask, word: String, picked: [String] = []) async throws {
        let id = ask.id
        var thread = ""
        switch ask.kind {
        case .mind, .missing:
            thread = try await core { try $0.answerMind(id: id, word: word, picked: picked) }
        case .approval:
            _ = try await core { try $0.answerApproval(id: String(id.dropFirst("approval:".count)), approve: word == "yes") }
        case .workflow:
            let workflow = String(id.dropFirst("workflow:".count))
            if word == "yes" {
                _ = try await core { try $0.enableWorkflow(id: workflow, enabled: true) }
                // What it tells and asks reaches this phone as notifications.
                await enableNotices()
            } else {
                try await core { try $0.removeWorkflow(id: workflow) }
            }
        case .run:
            try await send(word, to: id)
        }
        desk.answered(ask, word: word, picked: picked, thread: thread, now: .now)
        await loadToday()
    }

    /// Something said about a thing on Mind.
    func tell(_ ask: Ask, _ word: String) async throws {
        let id = ask.id
        let thread = try await core { try $0.answerMind(id: id, word: word, picked: []) }
        toldOnMind[id] = word
        await loadToday()
        // A box from before cards kept what is said on them: it is a conversation there.
        if !thread.isEmpty, mind?.things.first(where: { $0.id == id })?.talk.thread.isEmpty ?? true { openOver(thread, title: ask.line) }
    }

    /// Take an answer back: it asks again.
    func undo(_ id: String) async {
        do {
            doneToday = try await core { try $0.undoDone(id: id) }
            desk.letGo(id)
        } catch { show(error) }
        await loadToday()
    }

    func writing(on id: String, _ now: Bool) {
        if now { desk.writing.insert(id) } else { desk.writing.remove(id) }
        lookAgain()
    }

    func leftToday() {
        desk.left()
        lookAgain()
    }

    func lookedAtDone() { desk.lookedAtDone() }

    /// What went on on a card, as a conversation: only ever by the person's choice.
    func continueInChat(_ thread: String, title: String) async {
        do {
            _ = try await core { try $0.cardToConversation(thread: thread) }
            await loadThreads()
            openThread(thread, title: title)
        } catch { show(error) }
    }

    func say(_ text: String, undo: (() async -> Void)? = nil) {
        withAnimation(.snappy) { toast = Toast(text: text, undo: undo) }
    }

    func answer(guess id: String, word: String) async {
        do { _ = try await core { try $0.answerMind(id: id, word: word, picked: []) } } catch { show(error) }
        await loadToday()
    }

    /// Take it off the page at once, and tell the box after a few seconds
    /// in which it can be undone. One at a time: the one before goes first.
    func leave(_ thing: Ask, later: Bool) {
        leavingTask?.cancel()
        // Without a task the one before is on its way to the box already.
        let before = leavingTask == nil ? nil : leaving
        let now = Leaving(thing: thing, later: later)
        withAnimation(.snappy) {
            leaving = now
            desk.letGo(thing.id)
            lookAgain()
        }
        leavingTask = Task {
            if let before, before != now { await tell(before) }
            guard (try? await Task.sleep(for: .seconds(5))) != nil, leaving == now else { return }
            leavingTask = nil
            await tell(now)
            if leaving == now { leaving = nil }
            lookAgain()
        }
    }

    func undoLeaving() {
        guard let task = leavingTask else { return }
        task.cancel()
        leavingTask = nil
        leaving = nil
        lookAgain()
    }

    private func tell(_ left: Leaving) async {
        let id = left.thing.id
        if left.later {
            do { mind = try await core { try $0.laterMind(id: id) } } catch { show(error) }
        } else if left.thing.own || id.hasPrefix("run_") {
            await putAway(mind: id)
        } else {
            // A suggestion: putting it away is a no.
            await answer(guess: id, word: "no")
        }
        await loadToday()
    }

    func putAway(mind id: String) async {
        do { mind = try await core { try $0.putAwayMind(id: id) } } catch {
            show(error)
            await loadToday()
        }
    }

    // MARK: Conversations

    func loadThreads() async {
        if let list = try? await core({ try $0.conversations(find: "") }), list != threads { threads = list }
    }

    /// The app opened: the conversation they were in just now, or a new one.
    func startChat() async {
        await loadThreads()
        guard chat.thread == nil, !drafting, let last = Conversations(all: threads).fresh(now: .now) else { return }
        chat = OpenChat(thread: last.id, title: last.title)
    }

    /// Show a new conversation. It is kept from the first thing said in it.
    func freshConversation() {
        over = nil
        chatPath = NavigationPath()
        if chat.thread != nil { chat = OpenChat() }
        showSettings = false
        tab = 4
    }

    /// The person was away for a while: what they come back to is new.
    func backAfter(_ away: TimeInterval) {
        guard away > Conversations.justNow, chat.thread != nil, !drafting else { return }
        chatPath = NavigationPath()
        chat = OpenChat()
    }

    func archive(conversation id: String, _ archived: Bool) async {
        do { _ = try await core { try $0.archiveConversation(id: id, archived: archived) } } catch { return show(error) }
        if archived, chat.thread == id { chat = OpenChat() }
        if archived, over?.thread == id { over = nil }
        await loadThreads()
        guard archived else { return say("Conversation brought back") }
        say("Conversation archived") { [weak self] in await self?.archive(conversation: id, false) }
    }

    func delete(conversation id: String) async {
        do { try await core { try $0.forgetChat(thread: id) } } catch { return show(error) }
        if chat.thread == id { chat = OpenChat() }
        if over?.thread == id { over = nil }
        await loadThreads()
        say("Conversation deleted")
    }

    /// Called only by the active paired view. Retry on the next foreground
    /// poll if the box is unavailable or a sheet is still being dismissed.
    func routePendingTap() async {
        guard let tap = AppDelegate.pendingTap else { return }
        guard let destination = NoticeDestination.tapped(value: tap.destination, thread: tap.thread) else {
            AppDelegate.pendingTap = nil
            return
        }

        // Box itself must remain accessible to unlock or retry a connection.
        if destination != .box {
            guard let status = try? await core({ try $0.status() }),
                  !Task.isCancelled, AppDelegate.pendingTap?.id == tap.id else { return }
            locked = status.state == .locked
            guard !locked, !offline else { return }
        }

        let wantsBox = destination == .box || destination == .updates
        if browser.showing || showSettings || showAssistants || showUpdates || showApprovals || shownView != nil || over != nil || (showBox && !wantsBox) {
            browser.showing = false
            showSettings = false
            showAssistants = false
            showUpdates = false
            showApprovals = false
            shownView = nil
            over = nil
            showBox = false
            return
        }
        AppDelegate.pendingTap = nil
        switch destination {
        case .chat:
            if let thread = tap.thread { openThread(thread, title: tap.title) } else { tab = 4 }
        case .box, .updates:
            boxPages = []
            tab = 1
            boxPath = destination == .updates ? [.updates] : []
            showBox = true
        case .today:
            dashboardID = UUID()
            tab = 0
        case .devices:
            openSettings(.devices)
        }
    }

    /// Show what is said about a card over the page it is on: closed, they
    /// are back where they were. It is not among the conversations for that.
    func openOver(_ id: String, title: String) { over = OpenChat(thread: id, title: title) }

    /// The conversation that is over a page, as one of the others.
    func keepOver() async {
        guard let open = over, let id = open.thread else { return }
        if threads.contains(where: { $0.id == id }) { openThread(id, title: open.title) } else { await continueInChat(id, title: open.title) }
    }

    /// Show a conversation, from anywhere in the app.
    func openThread(_ id: String, title: String) {
        over = nil
        chatPath = NavigationPath()
        if chat.thread != id { chat = OpenChat(thread: id, title: title) }
        showSettings = false
        tab = 4
    }

    /// What was open over Settings goes with it.
    func settingsClosed() {
        showAssistants = false
        showBox = false
        showUpdates = false
        settingsPath = NavigationPath()
    }

    /// How many things on the box are not working.
    var troubles: Int {
        sources.filter { $0.state == "trouble" }.count + ((modelInfo?.trouble.isEmpty ?? true) ? 0 : 1)
    }

    /// Show a page under Settings, from anywhere in the app.
    func openSettings(_ page: SettingsPage) {
        var path = NavigationPath()
        path.append(page)
        settingsPath = path
        guard over != nil else { return showSettings = true }
        // One sheet goes before the next can come.
        over = nil
        Task {
            try? await Task.sleep(for: .milliseconds(600))
            showSettings = true
        }
    }

    /// A `sprite://` link opened from outside the app.
    func open(_ url: URL) {
        if url.host == "approve" {
            guard paired else { return }
            approving = true
            showAssistants = true
        } else {
            pendingLink = url.absoluteString
        }
    }
}

extension Notification.Name {
    /// Posted with the ids of notes the box changed.
    static let spriteNotesChanged = Notification.Name("spriteNotesChanged")
    /// Posted with this device's push token in hex, or nil when there is none.
    static let spritePushToken = Notification.Name("spritePushToken")
    static let spriteTapped = Notification.Name("spriteTapped")
}

extension SpriteError {
    /// What to show the person. (The generated `errorDescription` is a debug dump.)
    var text: String {
        switch self {
        case .Offline: return "Sprite can't be reached right now. Your notes are saved on this phone."
        case .Locked: return "Sprite is locked."
        case .NotPaired: return "This phone isn't paired with a Sprite yet."
        case .Refused(let reason), .Invalid(let reason): return reason
        case .Storage(let reason): return "Sprite's storage on this phone failed: \(reason)"
        }
    }
}
