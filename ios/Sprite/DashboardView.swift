import MapKit
import SwiftUI

/// The first tab: what the person's workflows show them, what waits for
/// their answer, and what the box told them lately. Nothing here is about
/// the box or how it is set up; that lives under Settings.
struct DashboardView: View {
    @EnvironmentObject var model: AppModel

    var body: some View {
        NavigationStack {
            List {
                ForEach(model.cards, id: \.workflowId) { card in
                    Section { CardView(card: card) } header: { Text(card.name) }
                }

                if model.waitingApprovals > 0 || model.waitingWorkflows > 0 {
                    Section("Waiting for you") {
                        if model.waitingApprovals > 0 {
                            Button { model.showApprovals = true } label: {
                                WaitingLine(
                                    title: model.waitingApprovals == 1 ? "A message is waiting for your OK" : "\(model.waitingApprovals) messages are waiting for your OK",
                                    text: "An assistant wrote it. Nothing is sent until you say so."
                                )
                            }.foregroundStyle(.primary)
                        }
                        if model.waitingWorkflows > 0 {
                            Button { model.tab = 3 } label: {
                                WaitingLine(
                                    title: model.waitingWorkflows == 1 ? "A workflow is waiting for your yes" : "\(model.waitingWorkflows) workflows are waiting for your yes",
                                    text: "An assistant wrote it. It does nothing until you switch it on."
                                )
                            }.foregroundStyle(.primary)
                        }
                    }
                }

                if !due.isEmpty {
                    Section("To do") {
                        ForEach(due, id: \.id) { item in
                            HStack(spacing: 12) {
                                Button { done(item) } label: {
                                    Image(systemName: "circle").font(.title2)
                                }
                                .buttonStyle(.borderless)
                                .accessibilityLabel("Done")
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(item.title).font(.headline)
                                    if item.dueAt > 0 {
                                        let at = Date(timeIntervalSince1970: TimeInterval(item.dueAt))
                                        Text(at.formatted(.relative(presentation: .named)))
                                            .font(.subheadline)
                                            .foregroundStyle(at < Date() ? Color.red : Color.secondary)
                                    }
                                }
                            }
                        }
                    }
                }

                if !model.goals.isEmpty {
                    Section("Goals") {
                        ForEach(model.goals, id: \.id) { goal in
                            VStack(alignment: .leading, spacing: 6) {
                                HStack(alignment: .firstTextBaseline) {
                                    Text(goal.title).font(.headline)
                                    Spacer()
                                    Text(Self.count(goal)).font(.subheadline.monospacedDigit()).foregroundStyle(.secondary)
                                }
                                if goal.target > 0 {
                                    ProgressView(value: min(goal.value / goal.target, 1))
                                        .tint(goal.state == "behind" || goal.state == "over" ? .red : goal.state == "met" ? .green : .accentColor)
                                }
                                Text(Self.words(goal)).font(.caption).foregroundStyle(.secondary)
                            }
                        }
                    }
                }

                if !model.views.isEmpty {
                    Section("Views") {
                        ForEach(model.views, id: \.id) { view in
                            Button { model.shownView = ViewLink(id: view.id, title: view.title) } label: {
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(view.title).font(.headline)
                                    if !view.about.isEmpty { Text(view.about).font(.subheadline).foregroundStyle(.secondary).lineLimit(2) }
                                }
                            }
                            .foregroundStyle(.primary)
                            .swipeActions { Button("Delete", role: .destructive) { remove(view) } }
                        }
                    }
                }

                if !told.isEmpty {
                    Section("Earlier") {
                        ForEach(told, id: \.seq) { notice in
                            VStack(alignment: .leading, spacing: 8) {
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(notice.title).font(.headline)
                                    if !notice.text.isEmpty { Text(notice.text).font(.subheadline).foregroundStyle(.secondary).lineLimit(4) }
                                    Text(Date(timeIntervalSince1970: TimeInterval(notice.at)).formatted(.relative(presentation: .named))).font(.caption).foregroundStyle(.secondary)
                                }
                                // Only the latest thing a run said can still be answered.
                                if answerable(notice) { AnswerButtons(run: notice.run, choices: notice.choices) { await model.refresh() } }
                            }
                            .swipeActions { Button("Done") { done(notice) }.tint(.spriteAmber) }
                        }
                    }
                }
            }
            .overlay {
                if model.cards.isEmpty && due.isEmpty && model.goals.isEmpty && model.views.isEmpty && told.isEmpty && model.waitingApprovals + model.waitingWorkflows == 0 && !closed {
                    ContentUnavailableView("Nothing to show yet", systemImage: "square.stack", description: Text("What your workflows show and tell you appears here."))
                }
            }
            .navigationTitle(Date.now.formatted(.dateTime.weekday(.wide)))
            .refreshable { await model.refresh(); await model.loadOverview() }
            .task { await model.refresh() }
            // A box that is locked or out of reach can show nothing new:
            // the page is dimmed and the one thing to do sits on top.
            .disabled(closed)
            .opacity(closed ? 0.3 : 1)
            .overlay {
                if closed {
                    Button { model.showBox = true } label: {
                        VStack(spacing: 10) {
                            Image(systemName: model.offline ? "wifi.slash" : "lock.fill")
                                .font(.system(size: 34, weight: .semibold))
                                .frame(width: 84, height: 84)
                                .background(Color.spriteAmber, in: Circle())
                                .foregroundStyle(Color.spriteNavy)
                            Text(model.offline ? "Your box is out of reach" : "Your box is locked").font(.headline)
                            Text(model.offline ? "Tap for more" : "Tap to unlock").font(.subheadline).foregroundStyle(.secondary)
                        }
                    }
                    .buttonStyle(.plain)
                }
            }
        }
    }

    private var closed: Bool { model.locked || model.offline }

    /// What the box told the person, leaving out what a card now shows:
    /// a workflow with a card speaks through it.
    private var told: [NoticeRow] {
        model.notices.filter { notice in !model.cards.contains { $0.run == notice.run && !notice.run.isEmpty } }
    }

    private static func number(_ value: Double) -> String {
        value == value.rounded() ? String(Int(value)) : String(format: "%.2f", value)
    }

    private static func count(_ goal: GoalRow) -> String {
        "\(number(goal.value)) of \(number(goal.target))"
    }

    private static func words(_ goal: GoalRow) -> String {
        let period = goal.per == "day" ? "today" : "this \(goal.per)"
        switch goal.state {
        case "met": return "Met \(period)"
        case "behind": return "Behind \(period)"
        case "over": return "Over \(period)"
        case "on_track": return goal.atMost ? "Within it \(period)" : "On track \(period)"
        default: return "Not counted yet"
        }
    }

    /// What is overdue or due before today ends.
    private var due: [TodoRow] {
        let end = Calendar.current.startOfDay(for: Date()).addingTimeInterval(86_400).timeIntervalSince1970
        return model.todo.filter { $0.dueAt > 0 && TimeInterval($0.dueAt) < end }
    }

    /// The person did it: it leaves the list, and one that repeats comes back when it is next due.
    private func done(_ item: TodoRow) {
        let id = item.id
        model.todo.removeAll { $0.id == id }
        Task {
            do {
                try await model.core { try $0.todoDone(id: id) }
                if let list = try? await model.core({ try $0.todo() }) { model.todo = list }
            } catch { model.show(error) }
        }
    }

    private func remove(_ view: ViewRow) {
        let id = view.id
        model.views.removeAll { $0.id == id }
        Task {
            do { try await model.core { try $0.removeView(id: id) } } catch { model.show(error) }
        }
    }

    /// The person is done with a notice: it leaves the dashboard.
    private func done(_ notice: NoticeRow) {
        model.notices.removeAll { $0.seq == notice.seq }
        Task {
            do { try await model.core { try $0.noticeDone(seq: notice.seq) } } catch { model.show(error) }
            await model.refresh()
        }
    }

    /// A notice still asks for an answer while it is the last one its run sent.
    private func answerable(_ notice: NoticeRow) -> Bool {
        !notice.choices.isEmpty && !notice.run.isEmpty && model.notices.first { $0.run == notice.run }?.seq == notice.seq
    }
}

private struct WaitingLine: View {
    let title: String
    let text: String

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(title).font(.headline)
            Text(text).font(.subheadline).foregroundStyle(.secondary)
        }
    }
}

/// One card: its main line, its text, its map, and the words to answer with.
struct CardView: View {
    let card: CardRow
    @State private var large = false

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            if !card.headline.isEmpty {
                Text(card.headline).font(.title2.weight(.bold)).foregroundStyle(card.urgent ? Color.spriteAmber : .primary)
            }
            if !card.parts.isEmpty {
                ForEach(Array(card.parts.enumerated()), id: \.offset) { _, part in CardPartView(part: part) }
            } else if !card.text.isEmpty {
                Text(card.text).font(.subheadline).foregroundStyle(.secondary)
            }
            if !card.route.isEmpty || !card.marks.isEmpty {
                RouteMap(card: card)
                    .frame(height: 190)
                    .clipShape(RoundedRectangle(cornerRadius: 12))
                    // Shown again with a new route, the map looks at the new one.
                    .id(card.at)
                    .contentShape(Rectangle())
                    .onTapGesture { large = true }
                    .fullScreenCover(isPresented: $large) { LargeMap(card: card) }
            }
            if !card.choices.isEmpty && !card.run.isEmpty { AnswerButtons(run: card.run, choices: card.choices) }
            Text(Date(timeIntervalSince1970: TimeInterval(card.at)).formatted(.relative(presentation: .named))).font(.caption).foregroundStyle(.secondary)
        }
        .padding(.vertical, 4)
    }
}

/// A part of a card that is a page: its heading, then a line for each
/// thing, with the time or day in front and a figure at the end.
struct CardPartView: View {
    let part: CardPart

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(part.title.uppercased())
                .font(.caption.weight(.semibold))
                .tracking(0.8)
                .foregroundStyle(Color.spriteAmber)
            if part.lines.isEmpty {
                Text(part.empty).font(.subheadline).foregroundStyle(.secondary)
            }
            ForEach(Array(part.lines.enumerated()), id: \.offset) { _, line in
                HStack(alignment: .firstTextBaseline, spacing: 10) {
                    if !line.lead.isEmpty {
                        Text(line.lead)
                            .font(.footnote.monospacedDigit())
                            .foregroundStyle(.secondary)
                            .frame(minWidth: 44, alignment: .leading)
                    }
                    VStack(alignment: .leading, spacing: 1) {
                        Text(line.title).font(.subheadline)
                        if !line.detail.isEmpty { Text(line.detail).font(.caption).foregroundStyle(.secondary) }
                    }
                    Spacer(minLength: 8)
                    if !line.figure.isEmpty {
                        Text(line.figure).font(.subheadline.monospacedDigit()).foregroundStyle(.secondary)
                    }
                }
            }
        }
        .padding(.top, 6)
    }
}

/// A route and the places marked on it, on Apple's map with its traffic.
/// The small one on a card stays still; opened, it can be moved and zoomed.
struct RouteMap: UIViewRepresentable {
    let card: CardRow
    var moves = false

    func makeCoordinator() -> Lines { Lines() }

    func makeUIView(context: Context) -> MKMapView {
        let map = MKMapView()
        map.delegate = context.coordinator
        map.showsTraffic = true
        map.isScrollEnabled = moves
        map.isZoomEnabled = moves
        map.isRotateEnabled = false
        map.isPitchEnabled = false
        // Still, a tap goes to the card, which opens the large map.
        map.isUserInteractionEnabled = moves
        draw(on: map)
        return map
    }

    func updateUIView(_ map: MKMapView, context: Context) {}

    private func draw(on map: MKMapView) {
        let line = card.route.map { CLLocationCoordinate2D(latitude: $0.lat, longitude: $0.lon) }
        var rect = MKMapRect.null
        if line.count > 1 {
            let route = MKPolyline(coordinates: line, count: line.count)
            map.addOverlay(route, level: .aboveRoads)
            rect = route.boundingMapRect
            map.addAnnotation(Pin(at: line[0], title: card.routeFrom.isEmpty ? "Start" : card.routeFrom, kind: "start"))
        }
        if let last = line.last {
            map.addAnnotation(Pin(at: last, title: card.routeTo.isEmpty ? "There" : card.routeTo, kind: "end"))
        }
        for mark in card.marks {
            map.addAnnotation(Pin(at: CLLocationCoordinate2D(latitude: mark.lat, longitude: mark.lon), title: mark.label, kind: mark.kind.isEmpty ? "place" : mark.kind))
        }
        for pin in map.annotations {
            let point = MKMapPoint(pin.coordinate)
            rect = rect.union(MKMapRect(x: point.x, y: point.y, width: 0, height: 0))
        }
        guard !rect.isNull else { return }
        // A single place still needs some map around it: about a kilometre.
        let room = max(rect.width, rect.height) * 0.05 + 4000
        map.setVisibleMapRect(rect.insetBy(dx: -room, dy: -room), edgePadding: UIEdgeInsets(top: 44, left: 24, bottom: 24, right: 24), animated: false)
    }

    final class Pin: NSObject, MKAnnotation {
        let coordinate: CLLocationCoordinate2D
        let title: String?
        let kind: String
        init(at: CLLocationCoordinate2D, title: String, kind: String) {
            coordinate = at
            self.title = title
            self.kind = kind
        }
    }

    final class Lines: NSObject, MKMapViewDelegate {
        func mapView(_ mapView: MKMapView, rendererFor overlay: MKOverlay) -> MKOverlayRenderer {
            guard let route = overlay as? MKPolyline else { return MKOverlayRenderer(overlay: overlay) }
            let line = MKPolylineRenderer(polyline: route)
            line.strokeColor = .systemBlue
            line.lineWidth = 6
            line.lineCap = .round
            line.lineJoin = .round
            return line
        }

        func mapView(_ mapView: MKMapView, viewFor annotation: MKAnnotation) -> MKAnnotationView? {
            guard let pin = annotation as? Pin else { return nil }
            let view = MKMarkerAnnotationView(annotation: pin, reuseIdentifier: nil)
            view.displayPriority = .required
            switch pin.kind {
            case "start":
                view.markerTintColor = UIColor(Color.spriteNavy)
                view.glyphImage = UIImage(systemName: "circle.fill")
            case "end":
                view.markerTintColor = UIColor(Color.spriteAmber)
            case "place":
                view.markerTintColor = UIColor(Color.spriteSky)
            default:
                view.markerTintColor = .systemRed
                view.glyphImage = UIImage(systemName: Self.symbol(pin.kind))
            }
            return view
        }

        static func symbol(_ kind: String) -> String {
            switch kind {
            case "accident": return "exclamationmark.triangle.fill"
            case "closure", "road closed": return "xmark.octagon.fill"
            case "slow": return "tortoise.fill"
            default: return "exclamationmark.circle.fill"
            }
        }
    }
}

/// A card's map, large: it can be moved and zoomed.
struct LargeMap: View {
    let card: CardRow
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            RouteMap(card: card, moves: true)
                .ignoresSafeArea(edges: .bottom)
                .navigationTitle(card.name)
                .navigationBarTitleDisplayMode(.inline)
                .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } } }
        }
    }
}
