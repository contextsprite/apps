import Foundation

/// A shape for the cloud to lean toward: the brush strokes the box sent,
/// fitted to the cloud's own room, where the middle is 0 and down is more.
/// It knows no shape by itself. The desktop's is in `cloud.js`.
struct CloudForm {
    struct Point {
        var x: Double
        var y: Double
    }

    /// A grain's place: on which stroke, how far along, and how far off it.
    struct Spot {
        let part: Int
        let along: Double
        let offX: Double
        let offY: Double
        /// Inside a filled stroke it has a fixed place.
        let inner: Point?
        /// How much it says about the shape: the rim of a filled body says most, its inside least.
        let tells: Double
        let fromX: Double
        let fromY: Double
    }

    /// Where a grain belongs just now.
    struct Place {
        let x: Double
        let y: Double
        let baseX: Double
        let baseY: Double
        /// Grains that stream along a stroke fade at its ends.
        let end: Double
    }

    private struct Part {
        var points: [Point]
        var lengths: [Double] = [0]
        let fill: Bool
        var wide: Double
        var about: Point
        let flow: Double
        let sway: Double
        let pulse: Double
        let turn: Double
        var share = 0.0
        var cosine = 1.0
        var sine = 0.0
    }

    let affinity: Double
    private var parts: [Part] = []

    init?(_ shape: CallShape) {
        affinity = min(1, max(0, shape.affinity))
        for stroke in shape.parts {
            var raw = stroke.path.map { Point(x: $0.x, y: -$0.y) }
            guard let first = raw.first, let end = raw.last else { continue }
            if raw.count > 2, stroke.closed, hypot(first.x - end.x, first.y - end.y) < 0.02 { raw.removeLast() }
            let points = CloudForm.curve(raw, closed: stroke.closed && raw.count > 2)
            let about: Point
            if let at = stroke.about {
                about = Point(x: at.x, y: -at.y)
            } else {
                let count = Double(points.count)
                about = Point(x: points.reduce(0) { $0 + $1.x } / count, y: points.reduce(0) { $0 + $1.y } / count)
            }
            parts.append(Part(points: points, fill: stroke.fill && raw.count > 2, wide: max(0.025, stroke.wide), about: about, flow: stroke.flow, sway: stroke.sway, pulse: stroke.pulse, turn: stroke.turn))
        }
        guard !parts.isEmpty else { return nil }
        fit()
    }

    /// Bring it to the middle, as large as there is room for.
    private mutating func fit() {
        var low = Point(x: .infinity, y: .infinity)
        var high = Point(x: -.infinity, y: -.infinity)
        for part in parts {
            for p in part.points {
                low = Point(x: min(low.x, p.x - part.wide), y: min(low.y, p.y - part.wide))
                high = Point(x: max(high.x, p.x + part.wide), y: max(high.y, p.y + part.wide))
            }
        }
        let scale = min(0.72 / max(0.2, high.x - low.x), 0.72 / max(0.2, high.y - low.y))
        let middle = Point(x: (low.x + high.x) / 2, y: (low.y + high.y) / 2)
        func fitted(_ p: Point) -> Point {
            Point(x: (p.x - middle.x) * scale, y: (p.y - middle.y) * scale)
        }
        for i in parts.indices {
            let points = parts[i].points.map(fitted)
            let wide = parts[i].wide * scale
            var lengths = [0.0]
            for k in points.indices.dropFirst() {
                lengths.append(lengths[k - 1] + hypot(points[k].x - points[k - 1].x, points[k].y - points[k - 1].y))
            }
            var area = (lengths.last ?? 0) * wide * 2 + Double.pi * wide * wide
            if parts[i].fill {
                var twice = 0.0
                for k in points.indices {
                    let next = points[(k + 1) % points.count]
                    twice += points[k].x * next.y - next.x * points[k].y
                }
                area += abs(twice) / 2
            }
            parts[i].points = points
            parts[i].wide = wide
            parts[i].lengths = lengths
            parts[i].about = fitted(parts[i].about)
            parts[i].share = pow(area, 0.8)
        }
    }

    /// A place for each of so many grains, more of them where there is more to fill.
    func spots(_ count: Int) -> [Spot] {
        let total = parts.reduce(0) { $0 + $1.share }
        var out: [Spot] = []
        out.reserveCapacity(count)
        for _ in 0..<count {
            var pick = Double.random(in: 0..<1) * total
            var index = 0
            for (i, part) in parts.enumerated() {
                index = i
                pick -= part.share
                if pick <= 0 { break }
            }
            let part = parts[index]
            let out1 = Double.random(in: 0..<1).squareRoot() * part.wide
            let th = Double.random(in: 0..<(2 * Double.pi))
            let offX = cos(th) * out1
            let offY = sin(th) * out1
            let along = Double.random(in: 0..<1)
            let inner = part.fill && Double.random(in: 0..<1) < 0.8 ? CloudForm.within(part.points) : nil
            let base = inner ?? CloudForm.at(along, of: part)
            var tells = 1.0
            if inner != nil {
                let near = part.points.map { hypot($0.x - base.x, $0.y - base.y) }.min() ?? 0
                tells = 0.3 + 0.7 * exp(-(near * near) / 0.0016)
            }
            out.append(Spot(part: index, along: along, offX: offX, offY: offY, inner: inner, tells: tells, fromX: base.x + offX, fromY: base.y + offY))
        }
        return out
    }

    /// How each stroke stands just now: rocked, turned and swollen.
    mutating func pose(t: Double, posed: Double) {
        for i in parts.indices {
            let part = parts[i]
            let n = Double(i)
            let angle = part.sway * 0.34 * sin(t * 1.5 + n * 0.5) + part.turn * posed * 0.7
            let size = 1 + part.pulse * 0.2 * sin(t * 2 + n * 0.4)
            parts[i].cosine = cos(angle) * size
            parts[i].sine = sin(angle) * size
        }
    }

    func place(_ spot: Spot, loose: Double, posed: Double) -> Place {
        let part = parts[spot.part]
        var along = spot.along
        var end = 1.0
        if part.flow != 0, spot.inner == nil {
            let moved = along + posed * part.flow * 0.16
            along = moved - moved.rounded(.down)
            end = min(1, min(along, 1 - along) * 9)
        }
        let base = spot.inner ?? CloudForm.at(along, of: part)
        let off = (spot.inner == nil ? 1 : 0.3) * loose
        let rx = base.x + spot.offX * off - part.about.x
        let ry = base.y + spot.offY * off - part.about.y
        let x = part.about.x + rx * part.cosine - ry * part.sine
        let y = part.about.y + rx * part.sine + ry * part.cosine
        return Place(x: x, y: y, baseX: base.x, baseY: base.y, end: end)
    }

    /// The point a part of the way along a stroke.
    private static func at(_ along: Double, of part: Part) -> Point {
        guard part.points.count > 1, let long = part.lengths.last else { return part.points[0] }
        let want = along * long
        var low = 1
        var high = part.lengths.count - 1
        while low < high {
            let middle = (low + high) / 2
            if part.lengths[middle] < want { low = middle + 1 } else { high = middle }
        }
        let a = part.points[low - 1]
        let b = part.points[low]
        let step = part.lengths[low] - part.lengths[low - 1]
        let u = step > 0 ? (want - part.lengths[low - 1]) / step : 0
        return Point(x: a.x + (b.x - a.x) * u, y: a.y + (b.y - a.y) * u)
    }

    /// A smooth curve through the points.
    private static func curve(_ points: [Point], closed: Bool) -> [Point] {
        let n = points.count
        guard n > 1 else { return points }
        func at(_ i: Int) -> Point {
            closed ? points[(i + n) % n] : points[max(0, min(n - 1, i))]
        }
        func between(_ a: Double, _ b: Double, _ c: Double, _ d: Double, _ u: Double) -> Double {
            let first = (c - a) * u
            let second = (2 * a - 5 * b + 4 * c - d) * u * u
            let third = (3 * b - a - 3 * c + d) * u * u * u
            return 0.5 * (2 * b + first + second + third)
        }
        var out: [Point] = []
        for i in 0..<(closed ? n : n - 1) {
            let a = at(i - 1)
            let b = at(i)
            let c = at(i + 1)
            let d = at(i + 2)
            for k in 0..<14 {
                let u = Double(k) / 14
                out.append(Point(x: between(a.x, b.x, c.x, d.x, u), y: between(a.y, b.y, c.y, d.y, u)))
            }
        }
        out.append(closed ? out[0] : points[n - 1])
        return out
    }

    /// Somewhere inside a closed stroke; none when a few tries find nothing.
    private static func within(_ points: [Point]) -> Point? {
        let xs = points.map(\.x)
        let ys = points.map(\.y)
        guard let left = xs.min(), let right = xs.max(), let top = ys.min(), let bottom = ys.max() else { return nil }
        for _ in 0..<12 {
            let x = left + Double.random(in: 0..<1) * (right - left)
            let y = top + Double.random(in: 0..<1) * (bottom - top)
            var hit = false
            var j = points.count - 1
            for i in points.indices {
                let a = points[i]
                let b = points[j]
                if (a.y > y) != (b.y > y), x < (b.x - a.x) * (y - a.y) / (b.y - a.y) + a.x { hit.toggle() }
                j = i
            }
            if hit { return Point(x: x, y: y) }
        }
        return nil
    }
}
