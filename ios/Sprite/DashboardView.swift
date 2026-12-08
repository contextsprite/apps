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
                if model.cards.isEmpty && told.isEmpty && model.waitingApprovals + model.waitingWorkflows == 0 && !closed {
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

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            if !card.headline.isEmpty {
                Text(card.headline).font(.title2.weight(.bold)).foregroundStyle(card.urgent ? Color.spriteAmber : .primary)
            }
            if !card.text.isEmpty { Text(card.text).font(.subheadline).foregroundStyle(.secondary) }
            if !card.route.isEmpty || !card.marks.isEmpty {
                RouteMap(card: card)
                    .frame(height: 190)
                    .clipShape(RoundedRectangle(cornerRadius: 12))
                    // Shown again with a new route, the map looks at the new one.
                    .id(card.at)
            }
            if !card.choices.isEmpty && !card.run.isEmpty { AnswerButtons(run: card.run, choices: card.choices) }
            Text(Date(timeIntervalSince1970: TimeInterval(card.at)).formatted(.relative(presentation: .named))).font(.caption).foregroundStyle(.secondary)
        }
        .padding(.vertical, 4)
    }
}

/// A route and the places marked on it, on Apple's map with its traffic.
struct RouteMap: View {
    let card: CardRow

    var body: some View {
        let line = card.route.map { CLLocationCoordinate2D(latitude: $0.lat, longitude: $0.lon) }
        Map(initialPosition: .rect(area), interactionModes: []) {
            if line.count > 1 {
                // A white edge under a strong blue: a pale line is lost on the map's own roads and traffic.
                MapPolyline(coordinates: line).stroke(.white, style: StrokeStyle(lineWidth: 9, lineCap: .round, lineJoin: .round))
                MapPolyline(coordinates: line).stroke(.blue, style: StrokeStyle(lineWidth: 5, lineCap: .round, lineJoin: .round))
            }
            if let first = line.first, line.count > 1 {
                Marker(card.routeFrom.isEmpty ? "Start" : card.routeFrom, systemImage: "circle.fill", coordinate: first).tint(Color.spriteNavy)
            }
            if let last = line.last {
                Marker(card.routeTo.isEmpty ? "There" : card.routeTo, coordinate: last).tint(Color.spriteAmber)
            }
            ForEach(Array(card.marks.enumerated()), id: \.offset) { _, mark in
                Marker(mark.label, systemImage: symbol(mark.kind), coordinate: CLLocationCoordinate2D(latitude: mark.lat, longitude: mark.lon))
                    .tint(mark.kind.isEmpty ? Color.spriteSky : .red)
            }
        }
        .mapStyle(.standard(showsTraffic: true))
    }

    /// The part of the map that holds the route and its marks, with room around.
    private var area: MKMapRect {
        var rect = MKMapRect.null
        let all = card.route.map { ($0.lat, $0.lon) } + card.marks.map { ($0.lat, $0.lon) }
        for (lat, lon) in all {
            let point = MKMapPoint(CLLocationCoordinate2D(latitude: lat, longitude: lon))
            rect = rect.union(MKMapRect(x: point.x, y: point.y, width: 0, height: 0))
        }
        // A single place still needs some map around it: about a kilometre.
        let room = max(rect.width, rect.height) * 0.2 + 4000
        return rect.insetBy(dx: -room, dy: -room)
    }

    private func symbol(_ kind: String) -> String {
        switch kind {
        case "accident": return "exclamationmark.triangle.fill"
        case "closure", "road closed": return "xmark.octagon.fill"
        case "slow": return "tortoise.fill"
        case "": return "mappin"
        default: return "exclamationmark.circle.fill"
        }
    }
}
