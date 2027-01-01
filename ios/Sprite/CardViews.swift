import MapKit
import SwiftUI

/// The map that goes with a card: a still one that opens large.
struct CardMap: View {
    let card: CardRow
    @State private var large = false

    var body: some View {
        if card.hasMap {
            Button { large = true } label: {
                RouteMap(card: card)
                    .frame(height: 190)
                    .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
                    .id(card.at)
                    .allowsHitTesting(false)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Open map for \(card.name)")
            .fullScreenCover(isPresented: $large) { LargeMap(card: card) }
        }
    }
}

extension CardRow {
    var hasMap: Bool { !route.isEmpty || !marks.isEmpty }
}

/// A part of a card that is a page: its heading, then a line for each
/// thing, with the time or day in front and a figure at the end.
struct CardPartView: View {
    let part: CardPart

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            if !part.title.isEmpty { Text(part.title).font(.subheadline.weight(.semibold)) }
            CardLinesView(part: part)
        }
        .padding(.top, 6)
    }
}

/// The lines of a card's part: the time or day in front, a figure at the end.
struct CardLinesView: View {
    let part: CardPart

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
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
