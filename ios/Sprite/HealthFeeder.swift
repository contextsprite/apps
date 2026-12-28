import Foundation
import HealthKit
import UIKit

/// One item on its way to the box.
struct HealthItem: Sendable {
    var kind: String
    /// Its own among all the source has, of whatever kind.
    var id: String
    var at: Date
    var title: String
    var fields: [String: Double]
}

/// Feeds the Health source: reads Apple Health on this phone, makes a
/// summary of each day, each night and each workout, and sends it to the
/// person's box and nowhere else. The box shows it to the person's own
/// app, and to models, assistants and workflows only the kinds the
/// person shares: see `HealthSection`.
///
/// Nothing read is kept in the app: Apple Health has it, so what did not
/// reach the box is read again. It only reads; it never writes to Health.
@MainActor
final class HealthFeeder: ObservableObject {
    @Published private(set) var sending = false
    @Published private(set) var problem: String?
    /// When the box last took what was read, and how many items that was.
    @Published private(set) var lastAt = UserDefaults.standard.double(forKey: "health.lastAt")
    @Published private(set) var lastCount = UserDefaults.standard.integer(forKey: "health.lastCount")

    /// The source on the box this phone feeds; nil while it feeds none.
    private(set) var sourceId: String? = UserDefaults.standard.string(forKey: "health.source") {
        didSet { UserDefaults.standard.set(sourceId, forKey: "health.source") }
    }
    var feeding: Bool { sourceId != nil }
    /// Whether this device has Apple Health: a Mac has not.
    static var available: Bool { HealthReader.available }

    /// The first time, so many days back; and a watch can be days late.
    private static let firstDays = 90
    private static let againDays = 3

    private let sprite: Sprite
    private let reader = HealthReader()
    private let work = DispatchQueue(label: "sprite.health", qos: .utility)
    /// Goes up when sending is switched on or off, so that a send under way
    /// at that moment does not count for what came after.
    private var turn = 0

    init(sprite: Sprite) {
        self.sprite = sprite
        // iOS starts the app in the background for new data; it must be
        // listening by the time the app has started.
        if feeding { watch() }
    }

    // MARK: Switching on and off

    /// Ask for permission, then start sending into `source`. iOS does not
    /// say what the person allowed: what they did not is simply not there.
    func start(source: String) async throws {
        try await reader.ask()
        turn += 1
        if sourceId != source { setLast(0, count: 0) }
        sourceId = source
        watch()
        await send()
    }

    /// Stop reading. What the box has stays there until the source is removed.
    func stop() {
        guard feeding else { return }
        turn += 1
        sourceId = nil
        problem = nil
        setLast(0, count: 0)
        reader.unwatch()
    }

    private func watch() {
        reader.watch { [weak self] in await self?.send() }
    }

    // MARK: Sending

    /// Send if it has been a while. Called whenever the app reaches the box.
    func sendIfDue() async {
        guard feeding, Date().timeIntervalSince1970 - lastAt > 900 else { return }
        await send()
    }

    /// Read the days since the last time that worked, and send them. A day
    /// that was sent before is sent again under the same id, so the box
    /// has one item for it, as it now stands.
    func send() async {
        guard let source = sourceId, !sending else { return }
        let mine = turn
        sending = true
        // iOS gives a background launch a few seconds; ask for them.
        let task = UIApplication.shared.beginBackgroundTask(withName: "sprite.health")
        defer {
            sending = false
            UIApplication.shared.endBackgroundTask(task)
        }
        let from = Self.firstDay(after: lastAt)
        do {
            let items = try await reader.read(from: from)
            guard mine == turn else { return }
            try await give(items, from: from, to: source)
            guard mine == turn else { return }
            setLast(Date().timeIntervalSince1970, count: items.count)
            problem = nil
        } catch {
            guard mine == turn else { return }
            // A locked phone keeps its health data shut; the next time will do.
            if (error as? HKError)?.code == .errorDatabaseInaccessible { return }
            problem = (error as? SpriteError)?.text ?? error.localizedDescription
        }
    }

    private static func firstDay(after last: Double) -> Date {
        let calendar = Calendar.current
        let today = calendar.startOfDay(for: Date())
        let first = calendar.date(byAdding: .day, value: -firstDays, to: today) ?? today
        guard last > 0 else { return first }
        let day = calendar.startOfDay(for: Date(timeIntervalSince1970: last))
        return max(calendar.date(byAdding: .day, value: -againDays, to: day) ?? day, first)
    }

    private func give(_ items: [HealthItem], from: Date, to source: String) async throws {
        let sprite = self.sprite
        try await withCheckedThrowingContinuation { (done: CheckedContinuation<Void, Error>) in
            work.async {
                done.resume(with: Result {
                    for kind in HealthReader.kinds {
                        let rows = items.filter { $0.kind == kind }.map { item in
                            FedRow(id: item.id, at: UInt64(max(item.at.timeIntervalSince1970, 0)), title: item.title, text: "", fieldsJson: Self.json(item.fields))
                        }
                        let keep = try items.isEmpty ? nil : Self.keep(sprite, source: source, kind: kind, rows: rows, from: from)
                        // The box takes at most 500 at a time; what to keep goes with the last of them.
                        var rest = rows[...]
                        repeat {
                            let batch = Array(rest.prefix(400))
                            rest = rest.dropFirst(batch.count)
                            let last = rest.isEmpty
                            if batch.isEmpty && keep == nil { break }
                            try sprite.feedItems(sourceId: source, kind: kind, items: batch, keep: last ? keep : nil)
                        } while !rest.isEmpty
                    }
                })
            }
        }
    }

    /// What the person deleted in Health leaves the box too, for the days
    /// just read: the ids the box is to keep, or nil when nothing went.
    private nonisolated static func keep(_ sprite: Sprite, source: String, kind: String, rows: [FedRow], from: Date) throws -> [String]? {
        let most: UInt32 = 500
        let held = try sprite.fedItems(sourceId: source, kind: kind, limit: most)
        // More than it shows at once: what it did not show must not be dropped.
        guard held.count < Int(most) else { return nil }
        let start = UInt64(max(from.timeIntervalSince1970, 0))
        let fresh = Set(rows.map(\.id))
        let gone = Set(held.filter { $0.at >= start && !fresh.contains($0.id) }.map(\.id))
        guard !gone.isEmpty else { return nil }
        return held.map(\.id).filter { !gone.contains($0) } + fresh
    }

    private func setLast(_ at: Double, count: Int) {
        lastAt = at
        lastCount = count
        UserDefaults.standard.set(at, forKey: "health.lastAt")
        UserDefaults.standard.set(count, forKey: "health.lastCount")
    }

    /// The latest days the box holds, for the person to see.
    func latestDays() async -> [FedRow] {
        guard let source = sourceId else { return [] }
        let sprite = self.sprite
        return await withCheckedContinuation { done in
            work.async { done.resume(returning: (try? sprite.fedItems(sourceId: source, kind: HealthReader.activity, limit: 7)) ?? []) }
        }
    }

    private nonisolated static func json(_ fields: [String: Double]) -> String {
        (try? JSONSerialization.data(withJSONObject: fields, options: [.sortedKeys])).flatMap { String(data: $0, encoding: .utf8) } ?? "{}"
    }
}

/// Reads Apple Health: days, nights and workouts, as summaries.
final class HealthReader: @unchecked Sendable {
    /// What a day has is kept in three kinds, so that each can be shared
    /// or not by itself.
    static let activity = "health_activity"
    static let heart = "health_heart"
    static let weight = "health_weight"
    static let sleep = "sleep"
    static let workout = "workout"
    static let kinds = [activity, heart, weight, sleep, workout]

    static var available: Bool {
        #if targetEnvironment(macCatalyst)
        return false
        #else
        return HKHealthStore.isHealthDataAvailable()
        #endif
    }

    /// One number of a day.
    private struct Measure {
        let kind: String
        let field: String
        let type: HKQuantityTypeIdentifier
        let unit: HKUnit
        let options: HKStatisticsOptions
        /// Digits kept after the point.
        let digits: Int
    }

    private static let measures: [Measure] = [
        Measure(kind: activity, field: "steps", type: .stepCount, unit: .count(), options: .cumulativeSum, digits: 0),
        Measure(kind: activity, field: "distance_km", type: .distanceWalkingRunning, unit: .meterUnit(with: .kilo), options: .cumulativeSum, digits: 1),
        Measure(kind: activity, field: "active_kcal", type: .activeEnergyBurned, unit: .kilocalorie(), options: .cumulativeSum, digits: 0),
        Measure(kind: activity, field: "exercise_min", type: .appleExerciseTime, unit: .minute(), options: .cumulativeSum, digits: 0),
        Measure(kind: heart, field: "resting_bpm", type: .restingHeartRate, unit: HKUnit.count().unitDivided(by: .minute()), options: .discreteAverage, digits: 0),
        Measure(kind: heart, field: "hrv_ms", type: .heartRateVariabilitySDNN, unit: .secondUnit(with: .milli), options: .discreteAverage, digits: 0),
        Measure(kind: weight, field: "weight_kg", type: .bodyMass, unit: .gramUnit(with: .kilo), options: .mostRecent, digits: 1),
    ]

    private let store = HKHealthStore()
    /// Touched on the main thread only.
    private var observers: [HKObserverQuery] = []

    private static var types: Set<HKObjectType> {
        var all: Set<HKObjectType> = [HKCategoryType(.sleepAnalysis), HKObjectType.workoutType()]
        for measure in measures { all.insert(HKQuantityType(measure.type)) }
        return all
    }

    /// iOS shows its own sheet, once for each kind of data.
    func ask() async throws {
        try await store.requestAuthorization(toShare: [], read: Self.types)
    }

    // MARK: Being told of new data

    /// Have iOS wake the app, at most once an hour, when there is more.
    @MainActor
    func watch(_ news: @escaping @MainActor @Sendable () async -> Void) {
        guard Self.available, observers.isEmpty else { return }
        let types: [HKSampleType] = [HKQuantityType(.stepCount), HKCategoryType(.sleepAnalysis), HKObjectType.workoutType()]
        for type in types {
            let query = HKObserverQuery(sampleType: type, predicate: nil) { _, done, error in
                guard error == nil else { return done() }
                Task { @MainActor in
                    await news()
                    // iOS stops waking an app that does not say it is done.
                    done()
                }
            }
            store.execute(query)
            observers.append(query)
            store.enableBackgroundDelivery(for: type, frequency: .hourly) { _, _ in }
        }
    }

    @MainActor
    func unwatch() {
        for query in observers { store.stop(query) }
        observers = []
        store.disableAllBackgroundDelivery { _, _ in }
    }

    // MARK: Reading

    /// Everything from the day `from` until now.
    func read(from: Date) async throws -> [HealthItem] {
        guard Self.available else { return [] }
        return try await days(from: from) + nights(from: from) + workouts(from: from)
    }

    private func days(from: Date) async throws -> [HealthItem] {
        var fields: [String: [Date: [String: Double]]] = [:]
        for measure in Self.measures {
            for (day, value) in try await daily(measure, from: from) {
                fields[measure.kind, default: [:]][day, default: [:]][measure.field] = Self.round(value, digits: measure.digits)
            }
        }
        return fields.flatMap { kind, days in
            days.map { day, fields in HealthItem(kind: kind, id: "\(kind)-\(Self.name(day))", at: day, title: Self.title(day), fields: fields) }
        }
    }

    /// One number for each day. Health itself counts what a phone and a
    /// watch both saw only once.
    private func daily(_ measure: Measure, from: Date) async throws -> [Date: Double] {
        let store = self.store
        return try await withCheckedThrowingContinuation { done in
            let query = HKStatisticsCollectionQuery(
                quantityType: HKQuantityType(measure.type),
                quantitySamplePredicate: HKQuery.predicateForSamples(withStart: from, end: nil, options: .strictStartDate),
                options: measure.options,
                anchorDate: from,
                intervalComponents: DateComponents(day: 1)
            )
            query.initialResultsHandler = { _, found, error in
                if let error, (error as? HKError)?.code != .errorNoData { return done.resume(throwing: error) }
                var out: [Date: Double] = [:]
                found?.enumerateStatistics(from: from, to: Date()) { statistics, _ in
                    let quantity: HKQuantity?
                    if measure.options.contains(.cumulativeSum) {
                        quantity = statistics.sumQuantity()
                    } else if measure.options.contains(.mostRecent) {
                        quantity = statistics.mostRecentQuantity()
                    } else {
                        quantity = statistics.averageQuantity()
                    }
                    if let quantity { out[Calendar.current.startOfDay(for: statistics.startDate)] = quantity.doubleValue(for: measure.unit) }
                }
                done.resume(returning: out)
            }
            store.execute(query)
        }
    }

    /// A night belongs to the day it ends on; what is slept after six in
    /// the evening belongs to the next.
    private func nights(from: Date) async throws -> [HealthItem] {
        let calendar = Calendar.current
        let evening = calendar.date(byAdding: .hour, value: -6, to: from) ?? from
        let found = try await samples(HKCategoryType(.sleepAnalysis), from: evening).compactMap { $0 as? HKCategorySample }
        let byDay = Dictionary(grouping: found) { sample in
            calendar.startOfDay(for: calendar.date(byAdding: .hour, value: 6, to: sample.endDate) ?? sample.endDate)
        }
        return byDay.keys.sorted().compactMap { day -> HealthItem? in
            guard day >= from, let all = byDay[day] else { return nil }
            func minutes(_ values: [HKCategoryValueSleepAnalysis]) -> Double {
                let wanted = Set(values.map(\.rawValue))
                return Self.minutes(all.filter { wanted.contains($0.value) }.map { DateInterval(start: $0.startDate, end: $0.endDate) })
            }
            let asleepValues = HKCategoryValueSleepAnalysis.allAsleepValues
            let asleep = minutes(Array(asleepValues))
            let sleeping = Set(asleepValues.map(\.rawValue))
            let slept = all.filter { sleeping.contains($0.value) }
            guard asleep > 0, let start = slept.map(\.startDate).min(), let end = slept.map(\.endDate).max() else { return nil }
            var fields = ["asleep_min": asleep, "from": start.timeIntervalSince1970.rounded(), "until": end.timeIntervalSince1970.rounded()]
            let parts: [(String, HKCategoryValueSleepAnalysis)] = [("in_bed_min", .inBed), ("awake_min", .awake), ("core_min", .asleepCore), ("deep_min", .asleepDeep), ("rem_min", .asleepREM)]
            for (field, value) in parts {
                let count = minutes([value])
                if count > 0 { fields[field] = count }
            }
            // Dated by its day, so that a night read again is found among that day's.
            return HealthItem(kind: Self.sleep, id: "\(Self.sleep)-\(Self.name(day))", at: day, title: "Night to \(Self.title(day))", fields: fields)
        }
    }

    private func workouts(from: Date) async throws -> [HealthItem] {
        try await samples(HKObjectType.workoutType(), from: from).compactMap { $0 as? HKWorkout }.filter { $0.startDate >= from }.map { workout in
            var fields = ["minutes": Self.round(workout.duration / 60, digits: 0)]
            func sum(_ type: HKQuantityTypeIdentifier, _ unit: HKUnit) -> Double? {
                workout.statistics(for: HKQuantityType(type))?.sumQuantity()?.doubleValue(for: unit)
            }
            if let burned = sum(.activeEnergyBurned, .kilocalorie()) { fields["active_kcal"] = Self.round(burned, digits: 0) }
            let distances: [HKQuantityTypeIdentifier] = [.distanceWalkingRunning, .distanceCycling, .distanceSwimming]
            if let far = distances.compactMap({ sum($0, .meterUnit(with: .kilo)) }).first(where: { $0 > 0 }) {
                fields["distance_km"] = Self.round(far, digits: 1)
            }
            return HealthItem(kind: Self.workout, id: workout.uuid.uuidString.lowercased(), at: workout.startDate, title: Self.title(workout.workoutActivityType), fields: fields)
        }
    }

    private func samples(_ type: HKSampleType, from: Date) async throws -> [HKSample] {
        let store = self.store
        return try await withCheckedThrowingContinuation { done in
            let query = HKSampleQuery(sampleType: type, predicate: HKQuery.predicateForSamples(withStart: from, end: nil), limit: HKObjectQueryNoLimit, sortDescriptors: nil) { _, found, error in
                if let error, (error as? HKError)?.code != .errorNoData { return done.resume(throwing: error) }
                done.resume(returning: found ?? [])
            }
            store.execute(query)
        }
    }

    // MARK: Words and numbers

    /// How many minutes these cover together: two devices that saw the
    /// same hour count it once.
    static func minutes(_ intervals: [DateInterval]) -> Double {
        var total: TimeInterval = 0
        var until = Date.distantPast
        for interval in intervals.sorted(by: { $0.start < $1.start }) where interval.end > until {
            total += interval.end.timeIntervalSince(max(interval.start, until))
            until = interval.end
        }
        return (total / 60).rounded()
    }

    private static func round(_ value: Double, digits: Int) -> Double {
        let scale = pow(10, Double(digits))
        return (value * scale).rounded() / scale
    }

    /// "2027-01-04", whatever calendar the phone is set to.
    private static func name(_ day: Date) -> String {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = .current
        let parts = calendar.dateComponents([.year, .month, .day], from: day)
        return String(format: "%04d-%02d-%02d", parts.year ?? 0, parts.month ?? 0, parts.day ?? 0)
    }

    private static func title(_ day: Date) -> String {
        day.formatted(.dateTime.day().month(.wide))
    }

    private static func title(_ activity: HKWorkoutActivityType) -> String {
        switch activity {
        case .walking: return "Walk"
        case .running: return "Run"
        case .cycling: return "Bike ride"
        case .swimming: return "Swim"
        case .hiking: return "Hike"
        case .yoga: return "Yoga"
        case .rowing: return "Rowing"
        case .functionalStrengthTraining, .traditionalStrengthTraining: return "Strength training"
        case .highIntensityIntervalTraining: return "Interval training"
        case .elliptical: return "Elliptical"
        case .tennis: return "Tennis"
        case .soccer: return "Football"
        default: return "Workout"
        }
    }
}
