import MapKit
import UIKit
import UserNotifications

/// A picture of a route on Apple's map, for a notification: the line, its
/// two ends, and the places marked along it. The extension has little
/// memory and time, so the picture is small and it gives up after a few
/// seconds; the notification then shows its words alone.
enum RoutePicture {
    static func attachment(route: [MapPoint], marks: [MapMark]) -> UNNotificationAttachment? {
        let line = route.map { CLLocationCoordinate2D(latitude: $0.lat, longitude: $0.lon) }
        var rect = MKMapRect.null
        for place in line + marks.map({ CLLocationCoordinate2D(latitude: $0.lat, longitude: $0.lon) }) {
            let point = MKMapPoint(place)
            rect = rect.union(MKMapRect(x: point.x, y: point.y, width: 0, height: 0))
        }
        let room = max(rect.width, rect.height) * 0.15 + 2000
        let options = MKMapSnapshotter.Options()
        options.mapRect = rect.insetBy(dx: -room, dy: -room)
        options.size = CGSize(width: 360, height: 220)
        options.scale = 2
        let look = MKStandardMapConfiguration()
        look.showsTraffic = true
        look.pointOfInterestFilter = .excludingAll
        options.preferredConfiguration = look

        var shot: MKMapSnapshotter.Snapshot?
        let done = DispatchSemaphore(value: 0)
        let snapshotter = MKMapSnapshotter(options: options)
        snapshotter.start(with: DispatchQueue.global(qos: .userInitiated)) { result, _ in
            shot = result
            done.signal()
        }
        if done.wait(timeout: .now() + 12) == .timedOut {
            snapshotter.cancel()
            return nil
        }
        guard let shot else { return nil }

        let format = UIGraphicsImageRendererFormat()
        format.scale = options.scale
        format.opaque = true
        let image = UIGraphicsImageRenderer(size: options.size, format: format).image { context in
            shot.image.draw(at: .zero)
            let pen = context.cgContext
            let path = UIBezierPath()
            for (i, place) in line.enumerated() {
                let point = shot.point(for: place)
                if i == 0 { path.move(to: point) } else { path.addLine(to: point) }
            }
            path.lineJoinStyle = .round
            path.lineCapStyle = .round
            // A pale edge keeps the line readable over the map's own colours.
            UIColor.white.withAlphaComponent(0.9).setStroke()
            path.lineWidth = 7
            path.stroke()
            UIColor(red: 0.13, green: 0.45, blue: 0.85, alpha: 1).setStroke()
            path.lineWidth = 4
            path.stroke()

            func dot(_ place: CLLocationCoordinate2D, _ colour: UIColor, _ radius: CGFloat) {
                let at = shot.point(for: place)
                let circle = CGRect(x: at.x - radius, y: at.y - radius, width: radius * 2, height: radius * 2)
                pen.setFillColor(UIColor.white.cgColor)
                pen.fillEllipse(in: circle.insetBy(dx: -2, dy: -2))
                pen.setFillColor(colour.cgColor)
                pen.fillEllipse(in: circle)
            }
            for mark in marks {
                dot(CLLocationCoordinate2D(latitude: mark.lat, longitude: mark.lon), mark.kind == "slow" || mark.kind.isEmpty ? .systemOrange : .systemRed, 5)
            }
            if let first = line.first { dot(first, UIColor(red: 0.07, green: 0.16, blue: 0.3, alpha: 1), 5) }
            if let last = line.last { dot(last, UIColor(red: 0.96, green: 0.68, blue: 0.2, alpha: 1), 7) }
        }

        guard let data = image.jpegData(compressionQuality: 0.8) else { return nil }
        let file = FileManager.default.temporaryDirectory.appendingPathComponent("sprite-route-\(UUID().uuidString).jpg")
        do {
            try data.write(to: file)
            return try UNNotificationAttachment(identifier: "route", url: file, options: nil)
        } catch {
            return nil
        }
    }
}
