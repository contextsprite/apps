import CoreLocation
import Foundation
import UIKit

/// A place the person named.
struct NamedPlace: Codable, Hashable, Identifiable {
    var id: String
    var name: String
    var lat: Double
    var lon: Double
    var radius: Double

    func distance(to location: CLLocation) -> Double {
        location.distance(from: CLLocation(latitude: lat, longitude: lon))
    }
}

/// One position waiting to reach the box.
private struct PendingFix: Codable {
    var id: String
    var at: UInt64
    var title: String
    var text: String
    var fields: String
}

/// Feeds the Location plugin: watches where this phone is with the
/// low-power services (cell-tower changes, visits, and the named places'
/// edges), and sends each position to the person's box and nowhere else.
/// Positions wait on the phone while the box is out of reach.
@MainActor
final class LocationFeeder: NSObject, ObservableObject, CLLocationManagerDelegate {
    @Published private(set) var authorization: CLAuthorizationStatus = .notDetermined
    @Published private(set) var places: [NamedPlace] = []
    @Published private(set) var lastTitle = UserDefaults.standard.string(forKey: "location.lastTitle") ?? ""
    @Published private(set) var lastAt = UserDefaults.standard.double(forKey: "location.lastAt")
    @Published private(set) var waiting = 0
    /// The newest position, for naming the place the person is at.
    private(set) var latest: CLLocation?

    /// The source on the box this phone feeds; nil while it feeds none.
    private(set) var sourceId: String? = UserDefaults.standard.string(forKey: "location.source") {
        didSet { UserDefaults.standard.set(sourceId, forKey: "location.source") }
    }
    var feeding: Bool { sourceId != nil }

    private let manager = CLLocationManager()
    private let sprite: Sprite
    private let work = DispatchQueue(label: "sprite.location", qos: .utility)
    private var queue: [PendingFix] = []
    private var lastPlace = UserDefaults.standard.string(forKey: "location.lastPlace") ?? ""
    private var lastSent: CLLocation?
    private var flushing = false

    init(sprite: Sprite) {
        self.sprite = sprite
        super.init()
        manager.delegate = self
        authorization = manager.authorizationStatus
        if let data = UserDefaults.standard.data(forKey: "location.places"), let saved = try? JSONDecoder().decode([NamedPlace].self, from: data) {
            places = saved
        }
        if let data = UserDefaults.standard.data(forKey: "location.queue"), let saved = try? JSONDecoder().decode([PendingFix].self, from: data) {
            queue = saved
            waiting = saved.count
        }
        // iOS starts the app in the background for a position; pick up where it left off.
        if feeding { begin() }
    }

    // MARK: Switching on and off

    /// Start sending this phone's position into `source`.
    func start(source: String) {
        sourceId = source
        manager.requestAlwaysAuthorization()
        begin()
        sendNow()
    }

    /// Stop watching and forget what was waiting.
    func stop() {
        sourceId = nil
        manager.stopMonitoringSignificantLocationChanges()
        #if !targetEnvironment(macCatalyst)
        manager.stopMonitoringVisits()
        #endif
        for region in manager.monitoredRegions { manager.stopMonitoring(for: region) }
        queue = []
        saveQueue()
    }

    private func begin() {
        guard feeding else { return }
        manager.desiredAccuracy = kCLLocationAccuracyHundredMeters
        #if !targetEnvironment(macCatalyst)
        if manager.authorizationStatus == .authorizedAlways {
            manager.allowsBackgroundLocationUpdates = true
            manager.pausesLocationUpdatesAutomatically = true
        }
        manager.startMonitoringVisits()
        #endif
        manager.startMonitoringSignificantLocationChanges()
        watchPlaces()
        flush()
    }

    /// One fresh position, now.
    func sendNow() {
        guard feeding else { return }
        lastSent = nil
        manager.requestLocation()
    }

    /// Watch the edges of the named places, so arriving and leaving are
    /// noticed within a minute or two. iOS allows twenty.
    private func watchPlaces() {
        for region in manager.monitoredRegions { manager.stopMonitoring(for: region) }
        guard feeding, CLLocationManager.isMonitoringAvailable(for: CLCircularRegion.self) else { return }
        for place in places.prefix(20) {
            let region = CLCircularRegion(center: CLLocationCoordinate2D(latitude: place.lat, longitude: place.lon), radius: max(place.radius, 100), identifier: place.id)
            region.notifyOnEntry = true
            region.notifyOnExit = true
            manager.startMonitoring(for: region)
        }
    }

    // MARK: Places

    /// Take the places from the box, which is where they are kept.
    func loadPlaces() async {
        guard let source = sourceId else { return }
        let sprite = self.sprite
        let rows: [FedRow]? = await withCheckedContinuation { done in
            work.async { done.resume(returning: try? sprite.fedItems(sourceId: source, kind: "place", limit: 100)) }
        }
        guard let rows else { return }
        let found: [NamedPlace] = rows.compactMap { row in
            guard let fields = try? JSONSerialization.jsonObject(with: Data(row.fieldsJson.utf8)) as? [String: Any],
                  let lat = fields["lat"] as? Double, let lon = fields["lon"] as? Double else { return nil }
            return NamedPlace(id: row.id, name: row.title, lat: lat, lon: lon, radius: fields["radius_m"] as? Double ?? 150)
        }
        setPlaces(found.sorted { $0.name.localizedCaseInsensitiveCompare($1.name) == .orderedAscending })
    }

    /// Name the place the phone is at now. Throws when the box did not take it.
    func namePlace(_ name: String) async throws {
        guard let here = latest else { throw LocationProblem.noPosition }
        // The box may have been given places since: from chat.
        await loadPlaces()
        var next = places.filter { $0.name.caseInsensitiveCompare(name) != .orderedSame }
        next.append(NamedPlace(id: UUID().uuidString.lowercased(), name: name, lat: here.coordinate.latitude, lon: here.coordinate.longitude, radius: 150))
        try await savePlaces(next)
        sendNow()
    }

    func removePlace(_ place: NamedPlace) async throws {
        await loadPlaces()
        try await savePlaces(places.filter { $0.id != place.id })
    }

    private func savePlaces(_ next: [NamedPlace]) async throws {
        guard let source = sourceId else { throw LocationProblem.notFeeding }
        let rows = next.map { place in
            FedRow(id: place.id, at: 0, title: place.name, text: place.name, fieldsJson: Self.json(["lat": place.lat, "lon": place.lon, "radius_m": place.radius]))
        }
        let sprite = self.sprite
        try await withCheckedThrowingContinuation { (done: CheckedContinuation<Void, Error>) in
            work.async { done.resume(with: Result { try sprite.feedItems(sourceId: source, kind: "place", items: rows, keep: rows.map(\.id)) }) }
        }
        setPlaces(next.sorted { $0.name.localizedCaseInsensitiveCompare($1.name) == .orderedAscending })
    }

    private func setPlaces(_ next: [NamedPlace]) {
        // The same places as before are left alone: watching them anew would report arriving again.
        let coded = try? JSONEncoder().encode(next)
        if coded != nil, coded == (try? JSONEncoder().encode(places)), !manager.monitoredRegions.isEmpty || next.isEmpty { return }
        places = next
        UserDefaults.standard.set(coded, forKey: "location.places")
        watchPlaces()
    }

    // MARK: Positions

    nonisolated func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
        Task { @MainActor in
            self.authorization = manager.authorizationStatus
            self.begin()
        }
    }

    nonisolated func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        guard let location = locations.last else { return }
        Task { @MainActor in self.record(location) }
    }

    #if !targetEnvironment(macCatalyst)
    nonisolated func locationManager(_ manager: CLLocationManager, didVisit visit: CLVisit) {
        let at = visit.departureDate == .distantFuture ? visit.arrivalDate : visit.departureDate
        let location = CLLocation(coordinate: visit.coordinate, altitude: 0, horizontalAccuracy: visit.horizontalAccuracy, verticalAccuracy: -1, timestamp: at == .distantPast ? Date() : at)
        Task { @MainActor in self.record(location) }
    }
    #endif

    nonisolated func locationManager(_ manager: CLLocationManager, didEnterRegion region: CLRegion) {
        Task { @MainActor in self.sendNow() }
    }

    nonisolated func locationManager(_ manager: CLLocationManager, didExitRegion region: CLRegion) {
        Task { @MainActor in self.sendNow() }
    }

    nonisolated func locationManager(_ manager: CLLocationManager, didFailWithError error: Error) {}

    private func record(_ location: CLLocation) {
        guard feeding, location.horizontalAccuracy >= 0, location.horizontalAccuracy < 2_000 else { return }
        if latest == nil || location.timestamp >= latest!.timestamp { latest = location }
        // The named place this is inside of, allowing for how sure the phone is.
        let slack = min(location.horizontalAccuracy, 150)
        let place = places.map { ($0, $0.distance(to: location)) }.filter { $0.1 <= $0.0.radius + slack }.min { $0.1 < $1.1 }?.0.name ?? ""
        // Standing still is not news.
        if let last = lastSent, place == lastPlace, location.distance(from: last) < 75, location.timestamp.timeIntervalSince(last.timestamp) < 900 { return }

        var fields: [String: Any] = [
            "lat": (location.coordinate.latitude * 100_000).rounded() / 100_000,
            "lon": (location.coordinate.longitude * 100_000).rounded() / 100_000,
            "accuracy_m": Int(location.horizontalAccuracy.rounded()),
        ]
        if location.speed >= 0 { fields["speed_kmh"] = Int((location.speed * 3.6).rounded()) }
        var title: String
        if place != lastPlace {
            if !lastPlace.isEmpty { fields["left"] = lastPlace }
            if !place.isEmpty { fields["arrived"] = place }
            title = place.isEmpty ? "Left \(lastPlace)" : "Arrived at \(place)"
        } else {
            title = place.isEmpty ? String(format: "%.3f, %.3f", location.coordinate.latitude, location.coordinate.longitude) : "At \(place)"
        }
        if !place.isEmpty { fields["place"] = place }

        let at = UInt64(max(location.timestamp.timeIntervalSince1970, 0))
        queue.append(PendingFix(id: "fix-\(at)", at: at, title: title, text: [place, lastPlace].filter { !$0.isEmpty }.joined(separator: " "), fields: Self.json(fields)))
        // Days out of reach: keep the newest.
        if queue.count > 2_000 { queue.removeFirst(queue.count - 2_000) }
        lastSent = location
        lastPlace = place
        lastTitle = title
        lastAt = location.timestamp.timeIntervalSince1970
        UserDefaults.standard.set(place, forKey: "location.lastPlace")
        UserDefaults.standard.set(lastTitle, forKey: "location.lastTitle")
        UserDefaults.standard.set(lastAt, forKey: "location.lastAt")
        saveQueue()
        flush()
    }

    private func saveQueue() {
        waiting = queue.count
        UserDefaults.standard.set(try? JSONEncoder().encode(queue), forKey: "location.queue")
    }

    /// Send what is waiting. What does not get through stays for next time.
    func flush() {
        guard let source = sourceId, !queue.isEmpty, !flushing else { return }
        flushing = true
        let batch = Array(queue.prefix(400))
        let rows = batch.map { FedRow(id: $0.id, at: $0.at, title: $0.title, text: $0.text, fieldsJson: $0.fields) }
        let sprite = self.sprite
        // iOS gives a background launch a few seconds; ask for them.
        let task = UIApplication.shared.beginBackgroundTask(withName: "sprite.location")
        work.async {
            let sent = (try? sprite.feedItems(sourceId: source, kind: "location", items: rows, keep: nil)) != nil
            Task { @MainActor in
                self.flushing = false
                if sent {
                    let ids = Set(batch.map(\.id))
                    self.queue.removeAll { ids.contains($0.id) }
                    self.saveQueue()
                    if !self.queue.isEmpty { self.flush() }
                }
                UIApplication.shared.endBackgroundTask(task)
            }
        }
    }

    private static func json(_ fields: [String: Any]) -> String {
        (try? JSONSerialization.data(withJSONObject: fields, options: [.sortedKeys])).flatMap { String(data: $0, encoding: .utf8) } ?? "{}"
    }
}

enum LocationProblem: LocalizedError {
    case noPosition
    case notFeeding

    var errorDescription: String? {
        switch self {
        case .noPosition: return "This phone doesn't know where it is yet. Try again in a moment."
        case .notFeeding: return "This phone isn't sending its location."
        }
    }
}
