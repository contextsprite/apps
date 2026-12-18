import MapKit
import SwiftUI

/// The first tab: what the person's workflows show them, what waits for
/// their answer, and what the box told them lately. Nothing here is about
/// the box or how it is set up; that lives under Settings.
struct DashboardView: View {
    @EnvironmentObject var model: AppModel

    @Environment(\.dynamicTypeSize) private var typeSize
    @State private var path: [Page] = []

    private enum Page: String, Hashable {
        case tasks = "To do"
        case tracking = "Tracking"
        case goals = "Goals"
        case views = "Views"
        case earlier = "Earlier"
    }

    private var waiting: Int {
        model.attentionItems.count
    }

    var body: some View {
        NavigationStack(path: $path) {
            List {
                if waiting > 0 {
                    Section {
                        attentionRows
                    } header: {
                        HStack {
                            Text("Needs attention")
                            Text(waiting.formatted()).font(.caption.bold())
                                .padding(.horizontal, 7).frame(minHeight: 22)
                                .foregroundStyle(Color.spriteNavy)
                                .background(Color.spriteAmber, in: Capsule())
                        }
                        .textCase(nil)
                    }
                }
                tiles
                    .listRowInsets(EdgeInsets())
                    .listRowBackground(Color.clear)
                    .listRowSeparator(.hidden)
            }
            .listStyle(.insetGrouped)
            .toolbar {
                if !pluginTiles.isEmpty {
                    ToolbarItem(placement: .topBarTrailing) {
                        Menu {
                            Section("Pinned tiles") {
                                ForEach(pluginTiles) { tile in
                                    Toggle(tile.title, isOn: pinBinding(tile.id))
                                }
                            }
                        } label: {
                            Label("Pinned tiles", systemImage: "pin")
                        }
                    }
                }
            }
            .sheet(item: $selectedPlugin) { tile in
                NavigationStack {
                    List {
                        if let part = tile.part {
                            CardPartView(part: part)
                        } else {
                            Text(tile.summary).font(.title2)
                        }
                        Text(Date(timeIntervalSince1970: TimeInterval(tile.at)), format: .dateTime.day().month().hour().minute())
                            .font(.footnote).foregroundStyle(.secondary)
                    }
                    .navigationTitle(tile.title)
                    .navigationBarTitleDisplayMode(.inline)
                    .toolbar {
                        ToolbarItem(placement: .confirmationAction) {
                            Button("Done") { selectedPlugin = nil }
                        }
                    }
                }
            }
            .navigationTitle(Date.now.formatted(.dateTime.weekday(.wide)))
            .navigationDestination(for: Page.self) { page in
                List { rows(page) }
                    .navigationTitle(page.rawValue)
                    .refreshable { await reload() }
                    .overlay {
                        if count(page) == 0 {
                            ContentUnavailableView("Nothing here right now", systemImage: "checkmark.circle")
                        }
                    }
            }
            .refreshable { await reload() }
            .task { await model.refresh() }
            .sheet(item: $openReport) { report in
                DailyReportSheet(card: report.card)
            }
        }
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
                .buttonStyle(SecondaryButtonStyle())
            }
        }
    }

    private func reload() async {
        await model.refresh()
        await model.loadOverview()
    }

    private func count(_ page: Page) -> Int {
        switch page {
        case .tasks: return due.count
        case .tracking: return tracking.count
        case .goals: return model.goals.count
        case .views: return otherViews.count
        case .earlier: return earlier.count
        }
    }

    @ViewBuilder
    private var attentionRows: some View {
        workflowRows(priority)
        noticeRows(told.filter(answerable))
        ForEach(model.approvals.filter { $0.state == "waiting" }, id: \.id) { ask in
            Button { model.showApprovals = true } label: {
                WaitingLine(title: ask.subject.isEmpty ? ask.about : ask.subject,
                            text: ask.to.isEmpty ? "Review message" : "Review message to " + ask.to.joined(separator: ", "))
            }
            .actionRow(neutral: true)
        }
        ForEach(model.workflows.filter(\.waiting), id: \.id) { workflow in
            NavigationLink {
                WorkflowView(id: workflow.id)
            } label: {
                WaitingLine(title: workflow.name, text: "Review proposed workflow")
            }
        }
    }

    private struct PluginTile: Identifiable {
        let id: String
        let title: String
        let icon: String
        let summary: String
        let at: UInt64
        let part: CardPart?
    }

    @State private var selectedPlugin: PluginTile?
    @AppStorage("dashboard.pins.v1") private var pinData = Data()

    private var pinned: Set<String> {
        (try? JSONDecoder().decode(Set<String>.self, from: pinData)) ?? ["weather"]
    }

    private func pinBinding(_ id: String) -> Binding<Bool> {
        Binding(get: { pinned.contains(id) }, set: { enabled in
            var next = pinned
            if enabled { next.insert(id) } else { next.remove(id) }
            if let data = try? JSONEncoder().encode(next) { pinData = data }
        })
    }

    // Source sections carry a display name. Resolve it to an active source
    // before offering a pin, and persist identifiers only, never report data.
    private var pluginTiles: [PluginTile] {
        var result: [PluginTile] = []
        // The weather is what this morning's report said: an older report's is not shown as today's.
        if let report = reportCard, report.headline.contains("°"),
           Calendar.current.isDateInToday(Date(timeIntervalSince1970: TimeInterval(report.at))),
           model.plugins.contains(where: { $0.id == "weather" }) {
            result.append(PluginTile(id: "weather", title: "Weather", icon: "cloud.sun.fill",
                                     summary: report.headline, at: report.at, part: nil))
        }
        var seen = Set<String>()
        for card in model.cards.sorted(by: { $0.at > $1.at }) {
            for part in card.parts where !part.source.isEmpty {
                guard let source = model.sources.first(where: { $0.name == part.source && !$0.paused }) else { continue }
                let id = source.id + ":" + part.title
                guard seen.insert(id).inserted else { continue }
                let summary = part.lines.first.map { [$0.title, $0.figure].filter { !$0.isEmpty }.joined(separator: " · ") } ?? part.empty
                result.append(PluginTile(id: id, title: part.title, icon: ConnectorRow.symbol(for: source.connector),
                                         summary: summary, at: card.at, part: part))
            }
        }
        return result
    }

    private var tiles: some View {
        let overdue = due.filter { TimeInterval($0.dueAt) < Date.now.timeIntervalSince1970 }.count
        let behind = model.goals.filter { $0.state == "behind" || $0.state == "over" }.count
        let columns = Array(repeating: GridItem(.flexible(), spacing: 12, alignment: .top), count: typeSize.isAccessibilitySize ? 1 : 2)
        return LazyVGrid(columns: columns, spacing: 12) {
            ForEach(pluginTiles.filter { pinned.contains($0.id) }) { plugin in
                Button { selectedPlugin = plugin } label: {
                    DashboardTile(title: plugin.title, icon: plugin.icon, badge: 0, detail: plugin.summary)
                }
                .contextMenu {
                    Button("Unpin", systemImage: "pin.slash") { pinBinding(plugin.id).wrappedValue = false }
                }
            }
            if reportView != nil || reportCard != nil {
                Button {
                    if let view = reportView {
                        model.shownView = ViewLink(id: view.id, title: "Daily report")
                    } else if let card = reportCard {
                        openReport = ReportSnapshot(card: card)
                    }
                } label: {
                    DashboardTile(title: "Daily report", icon: "newspaper", badge: 0, detail: nil)
                }
            }
            tile(.tasks, "checklist", badge: overdue, detail: overdue > 0 ? "\(overdue) overdue" : "\(due.count) due today")
            tile(.tracking, "square.stack", detail: tracking.count == 1 ? tracking.first?.name : "\(tracking.count) workflows")
            tile(.goals, "target", badge: behind, detail: behind > 0 ? "\(behind) off track" : "\(model.goals.filter { $0.state == "met" }.count) of \(model.goals.count) met")
            tile(.views, "rectangle.on.rectangle", detail: otherViews.count == 1 ? "1 saved view" : "\(otherViews.count) saved views")
            tile(.earlier, "clock", detail: earlier.count == 1 ? "1 update" : "\(earlier.count) updates")
        }
        .buttonStyle(TileStyle())
    }

    @ViewBuilder
    private func tile(_ page: Page, _ icon: String, badge: Int = 0, detail: String?) -> some View {
        if count(page) > 0 || page == .tasks || page == .earlier {
            Button { path.append(page) } label: {
                DashboardTile(title: page.rawValue, icon: icon, badge: badge, detail: detail)
            }
        }
    }

    @ViewBuilder
    private func rows(_ page: Page) -> some View {
        switch page {
        case .tasks:
            ForEach(due, id: \.id) { item in
                Button { done(item) } label: {
                    HStack(spacing: 12) {
                        Image(systemName: "circle").font(.title2)
                        VStack(alignment: .leading, spacing: 2) {
                            Text(item.title).font(.headline)
                            let at = Date(timeIntervalSince1970: TimeInterval(item.dueAt))
                            Text(at.formatted(.relative(presentation: .named)))
                                .font(.subheadline)
                                .foregroundStyle(at < Date() ? Color.red : Color.secondary)
                        }
                    }
                }
                .actionRow(neutral: true)
                .accessibilityHint("Mark as done")
            }
        case .tracking:
            workflowRows(tracking)
        case .goals:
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
        case .views:
            ForEach(otherViews, id: \.id) { view in
                Button { model.shownView = ViewLink(id: view.id, title: view.title) } label: {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(view.title).font(.headline)
                        if !view.about.isEmpty { Text(view.about).font(.subheadline).foregroundStyle(.secondary).lineLimit(2) }
                    }
                }
                .actionRow(neutral: true)
                .swipeActions { Button("Delete", role: .destructive) { remove(view) } }
            }
        case .earlier:
            noticeRows(earlier)
        }
    }

    private var earlier: [NoticeRow] { told.filter { !answerable($0) } }

    private func noticeRows(_ notices: [NoticeRow]) -> some View {
        ForEach(notices, id: \.seq) { notice in
            VStack(alignment: .leading, spacing: 8) {
                NavigationLink {
                    ScrollView {
                        VStack(alignment: .leading, spacing: 16) {
                            Text(notice.title).font(.title.bold())
                            Text(Date(timeIntervalSince1970: TimeInterval(notice.at)), format: .dateTime.day().month(.wide).year().hour().minute())
                                .font(.subheadline).foregroundStyle(.secondary)
                            Text(notice.text).textSelection(.enabled)
                            if answerable(notice) {
                                AnswerButtons(run: notice.run, choices: notice.choices) { await model.refresh() }
                            }
                        }
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding()
                    }
                    .navigationTitle("Update")
                    .navigationBarTitleDisplayMode(.inline)
                } label: {
                    VStack(alignment: .leading, spacing: 4) {
                        Text(notice.title).font(.headline)
                        if !notice.text.isEmpty { Text(notice.text).font(.subheadline).foregroundStyle(.secondary).lineLimit(2) }
                        Text(Date(timeIntervalSince1970: TimeInterval(notice.at)).formatted(.relative(presentation: .named))).font(.caption).foregroundStyle(.secondary)
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .contentShape(Rectangle())
                }
                // Only the latest thing a run said can still be answered.
                if answerable(notice) { AnswerButtons(run: notice.run, choices: notice.choices) { await model.refresh() } }
            }
            .swipeActions { Button("Done") { done(notice) }.tint(.spriteAmber) }
        }
    }

    private struct ReportSnapshot: Identifiable {
        let id = UUID()
        let card: CardRow
    }
    @State private var openReport: ReportSnapshot?

    // The hub currently supplies display names, not a report type or view ID.
    private var reportView: ViewRow? {
        model.views.first { ["daily report", "morning report"].contains($0.title.lowercased()) }
    }

    private var reportCard: CardRow? {
        model.cards.first { card in
            guard !card.urgent, card.choices.isEmpty, card.route.isEmpty, card.marks.isEmpty else { return false }
            let name = model.workflows.first { $0.id == card.workflowId }?.name.lowercased() ?? ""
            return name == "morning report" || name.hasPrefix("morning report (") ||
                name == "daily report" || card.name.lowercased() == "daily report"
        }
    }

    private var otherViews: [ViewRow] { model.views.filter { $0.id != reportView?.id } }
    private var remaining: [CardRow] {
        let reportID = reportCard?.workflowId
        return model.cards.filter { $0.workflowId != reportID }
    }
    private var priority: [CardRow] { model.attentionCards }
    private var tracking: [CardRow] { remaining.filter { !$0.urgent && $0.choices.isEmpty } }

    private func workflowRows(_ cards: [CardRow]) -> some View {
        ForEach(cards, id: \.workflowId) { card in
            VStack(alignment: .leading, spacing: 4) {
                Text(card.name).font(.subheadline.weight(.medium)).foregroundStyle(.secondary)
                CardView(card: card)
            }
        }
    }

    private var closed: Bool { model.locked || model.offline }

    private var told: [NoticeRow] { model.dashboardNotices }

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
        guard let end = Calendar.current.dateInterval(of: .day, for: .now)?.end.timeIntervalSince1970 else { return [] }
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

    private func answerable(_ notice: NoticeRow) -> Bool { model.canAnswer(notice) }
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
                Button { large = true } label: {
                    RouteMap(card: card)
                        .frame(height: 190)
                        .clipShape(RoundedRectangle(cornerRadius: 12))
                        .id(card.at)
                        .allowsHitTesting(false)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.borderless)
                .accessibilityLabel("Open map for \(card.name)")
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

/// Older workflows send the report as a structured card, without a saved view.
private struct DailyReportSheet: View {
    let card: CardRow
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            SealedPage(html: html)
                .navigationTitle("Daily report")
                .navigationBarTitleDisplayMode(.inline)
                .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } } }
        }
    }

    private func escape(_ value: String) -> String {
        value.replacingOccurrences(of: "&", with: "&amp;")
            .replacingOccurrences(of: "<", with: "&lt;")
            .replacingOccurrences(of: ">", with: "&gt;")
    }

    private var html: String {
        var page = """
        <!doctype html><meta name="viewport" content="width=device-width, initial-scale=1">
        <meta name="color-scheme" content="light dark">
        <style>body{font:-apple-system-body;margin:20px;overflow-wrap:anywhere}
        h2{font:-apple-system-headline;margin:1.6em 0 .4em}
        article{display:flex;gap:12px;padding:10px 0;border-bottom:1px solid #8884}
        span{flex:1;min-width:0}small{display:block;opacity:.75}p{white-space:pre-wrap}</style>
        <p>\(escape(card.headline))</p>
        """
        if card.parts.isEmpty { page += "<p>\(escape(card.text))</p>" }
        for part in card.parts {
            page += "<h2>\(escape(part.title))</h2>"
            if part.lines.isEmpty { page += "<p>\(escape(part.empty))</p>" }
            for line in part.lines {
                page += "<article>\(escape(line.lead))<span>\(escape(line.title))<small>\(escape(line.detail))</small></span>\(escape(line.figure))</article>"
            }
        }
        return page
    }
}

private struct DashboardTile: View {
    let title: String
    let icon: String
    let badge: Int
    let detail: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 5) {
            HStack {
                SymbolTile(symbol: icon, tint: .spriteAmber, size: 36)
                Spacer()
                if badge > 0 {
                    Text(badge.formatted())
                        .font(.caption.bold().monospacedDigit())
                        .padding(.horizontal, 7).frame(minHeight: 22)
                        .foregroundStyle(Color.spriteNavy)
                        .background(Color.spriteAmber, in: Capsule())
                }
            }
            .accessibilityHidden(true)
            Spacer(minLength: 10)
            Text(title).font(.headline)
            if let detail {
                Text(detail).font(.subheadline).foregroundStyle(.secondary).lineLimit(2)
            }
        }
        .padding(15)
        .frame(maxWidth: .infinity, minHeight: 126, alignment: .topLeading)
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
    }
}

private struct TileStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .multilineTextAlignment(.leading)
            .foregroundStyle(.primary)
            .background(Color(uiColor: .secondarySystemGroupedBackground))
            .overlay(Color.primary.opacity(configuration.isPressed ? 0.12 : 0).allowsHitTesting(false))
            .clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
            .contentShape(Rectangle())
    }
}
