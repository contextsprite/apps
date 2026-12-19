import EventKit
import SwiftUI

/// Puts what the box read out of the mail into the calendar on this phone.
/// The box cannot write to a calendar itself, so it hands each thing over
/// until this phone has answered for it.
@MainActor
final class CalendarKeeper: ObservableObject {
    static let shared = CalendarKeeper()
    private static let onKey = "calendar-adds-on"
    private static let whichKey = "calendar-adds-calendar"
    private static let doneKey = "calendar-adds-done"
    private let store = EKEventStore()
    private var working = false
    @Published var on = UserDefaults.standard.bool(forKey: CalendarKeeper.onKey) {
        didSet { UserDefaults.standard.set(on, forKey: Self.onKey) }
    }
    @Published var which = UserDefaults.standard.string(forKey: CalendarKeeper.whichKey) ?? "" {
        didSet { UserDefaults.standard.set(which, forKey: Self.whichKey) }
    }
    /// What it put in the calendar this time the app was open, the latest first.
    @Published var added: [String] = []

    var allowed: Bool { EKEventStore.authorizationStatus(for: .event) == .fullAccess }
    func ask() async -> Bool { (try? await store.requestFullAccessToEvents()) ?? false }
    var calendars: [EKCalendar] { allowed ? store.calendars(for: .event).filter(\.allowsContentModifications).sorted { $0.title < $1.title } : [] }
    private var chosen: EKCalendar? { calendars.first { $0.calendarIdentifier == which } ?? store.defaultCalendarForNewEvents }

    /// A day, or a moment on this phone's clock, as the box writes them.
    static func moment(_ text: String) -> (date: Date, wholeDay: Bool)? {
        let format = DateFormatter()
        format.locale = Locale(identifier: "en_US_POSIX")
        format.timeZone = .current
        format.dateFormat = "yyyy-MM-dd'T'HH:mm"
        if let date = format.date(from: text) { return (date, false) }
        format.dateFormat = "yyyy-MM-dd"
        if let date = format.date(from: text) { return (date, true) }
        return nil
    }

    /// Put what waits in the calendar, each once, and tell the box.
    func run(_ model: AppModel) async {
        guard on, allowed, !working else { return }
        working = true
        defer { working = false }
        guard let waiting = try? await model.core({ try $0.calendarAdds() }), !waiting.isEmpty, let calendar = chosen else { return }
        // Saved here but not yet told to the box: told again, not saved again.
        var done = UserDefaults.standard.dictionary(forKey: Self.doneKey) as? [String: String] ?? [:]
        for add in waiting {
            let key = add.key
            var id = done[key] ?? ""
            if id.isEmpty, let start = Self.moment(add.start) {
                let event = EKEvent(eventStore: store)
                event.calendar = calendar
                event.title = add.title
                event.startDate = start.date
                event.isAllDay = start.wholeDay
                if let end = Self.moment(add.end), end.date >= start.date { event.endDate = end.date }
                else { event.endDate = start.wholeDay ? start.date : start.date.addingTimeInterval(3600) }
                if !add.place.isEmpty { event.location = add.place }
                event.notes = add.note
                do { try store.save(event, span: .thisEvent) } catch { continue }
                id = event.eventIdentifier ?? "added"
                done[key] = id
                if done.count > 200 { done.removeValue(forKey: done.keys.sorted()[0]) }
                UserDefaults.standard.set(done, forKey: Self.doneKey)
                added.insert(add.title, at: 0)
            }
            // One whose day cannot be read is left out, so it is not handed over for ever.
            let eventID = id
            _ = try? await model.core { try $0.calendarAdded(key: key, eventId: eventID) }
        }
    }
}

/// Whether Sprite puts things in the calendar, and in which one.
struct CalendarSettingsView: View {
    @EnvironmentObject var model: AppModel
    @ObservedObject private var keeper = CalendarKeeper.shared
    @State private var problem: String?

    var body: some View {
        Form {
            Section {
                Toggle("Add to my calendar", isOn: Binding(get: { keeper.on && keeper.allowed }, set: { turn($0) }))
            } footer: {
                Text("Appointments and deadlines your box finds in your mail are put in your calendar.")
            }
            if keeper.on && keeper.allowed {
                Section {
                    Picker("Calendar", selection: $keeper.which) {
                        Text("The usual one").tag("")
                        ForEach(keeper.calendars, id: \.calendarIdentifier) { Text($0.title).tag($0.calendarIdentifier) }
                    }
                }
                if !keeper.added.isEmpty {
                    Section("Added just now") { ForEach(keeper.added, id: \.self) { Text($0) } }
                }
            }
            if let problem {
                Section { Label(problem, systemImage: "exclamationmark.triangle.fill").font(.footnote) }
            }
        }
        .navigationTitle("Calendar")
        .navigationBarTitleDisplayMode(.inline)
    }

    private func turn(_ on: Bool) {
        guard on else { keeper.on = false; return }
        Task {
            if await keeper.ask() {
                keeper.on = true
                problem = nil
                await keeper.run(model)
            } else {
                problem = "Sprite may not use your calendar. Allow it in the Settings app, under Sprite."
            }
        }
    }
}
