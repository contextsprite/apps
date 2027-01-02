import SwiftUI

/// Sprite on a call: a body of grains with no outline of its own, held
/// together by its own gravity and carried in a slow liquid. Sound goes
/// through it as ripples. Speaking gives out (warm, wide, swelling with each
/// word); listening takes in (cool, gathered, drawing closer); thinking opens
/// a hole in the middle that the grains go round, and now and then they
/// gather into a glimpse of a shape on its mind, and let go of it again.
struct SpriteCloud: View {
    let phase: CallModel.Phase
    let muted: Bool
    /// What is on its mind while it thinks.
    let mind: CallMind
    /// How loud what it hears and what it says are just now, from 0 to 1.
    let levels: () -> (heard: Double, spoken: Double)
    @Environment(\.accessibilityReduceMotion) private var still
    @Environment(\.colorScheme) private var scheme
    @State private var cloud = CloudBody(count: 1300)

    private var mode: CloudBody.Mode {
        switch phase {
        case .connecting: return .off
        case .listening: return muted ? .off : .listening
        case .thinking: return .thinking
        case .speaking: return .speaking
        }
    }

    var body: some View {
        TimelineView(.animation(paused: still)) { time in
            Canvas { context, size in
                let mode = self.mode
                let now = levels()
                let aim: Double = mode == .speaking ? now.spoken : mode == .listening ? now.heard : 0
                cloud.draw(&context, size: size, date: time.date, still: still, mode: mode, aim: aim, light: scheme == .light, mind: mind)
            }
        }
        .accessibilityHidden(true)
    }
}

/// The grains and how they move. It is the same cloud every time: its
/// numbers come from one seed.
final class CloudBody {
    enum Mode {
        case listening, thinking, speaking, off
    }

    private struct Grain {
        var x: Double
        var y: Double
        var vx = 0.0
        var vy = 0.0
        /// The distance from the middle the body's gravity holds it at.
        let home: Double
        let deep: Double
        let ink: Int
        let beat: Double
        let at: Double
        let big: Bool
        let drift: Double
        let bob: Double
        let spin: Double
        let flare: Double
        /// Where it rests when motion is reduced.
        let restX: Double
        let restY: Double
        /// How readily it joins a shape, and its place in the one there is.
        var joins = 0.0
        var spot: CloudForm.Spot?
    }

    private struct Ring {
        let born: Double
        let strong: Double
        let inward: Bool
        let wob: Double
    }

    private struct Wave {
        let rad: Double
        let amp: Double
        let wob: Double
        let dir: Double
    }

    private static let body = 0.27
    private static let hole = 0.1
    private static let dark: [[Double]] = [[132, 225, 175], [157, 196, 242], [255, 204, 102], [205, 250, 222], [150, 160, 255], [255, 246, 228]]
    private static let lit: [[Double]] = [[0, 122, 84], [28, 84, 188], [196, 104, 0], [0, 138, 128], [88, 62, 196], [44, 56, 89]]

    private var grains: [Grain] = []
    private var rings: [Ring] = []
    private var seed: UInt64 = 11
    private var began: Date?
    private var last = 0.0
    private var lastRing = 0.0
    private var level = 0.0
    private var energy = 0.0
    private var swell = 0.0
    private var was = 0.0
    private var turn = 0.0
    private var glow = 1.0
    private var warm = 0.0
    private var give = 0.0
    /// The shape it leans toward, how near it is, and since when it is
    /// posed and glimpsed. Each thing the person says has its own shapes.
    private var form: CloudForm?
    private var letting = false
    private var lean = 0.0
    private var posed = 0.0
    private var since = 0.0
    private var turnOf = 0
    private var mindOf = -1
    /// A glimpse: how long it is from one to the next, and the part of that the shape is there.
    private static let glimpse = 5.2
    private static let there = 0.6
    /// How much the shape's grains stand out from the others.
    private static let clear = 0.7

    init(count: Int) {
        var made: [Grain] = []
        made.reserveCapacity(count)
        for _ in 0..<count {
            let spread = pow(rnd(), 0.62) * (0.75 + rnd() * 0.4)
            let home = CloudBody.body * spread
            let th = rnd() * 6.283
            let deep = rnd()
            let ink = rnd() < 0.16 ? 5 : Int(rnd() * 5)
            let beat = 0.7 + rnd() * 2.2
            let at = rnd() * 6.28
            let big = rnd() < 0.035
            let drift = (rnd() - 0.5) * 0.1
            let bob = 0.18 + rnd() * 0.6
            let way: Double = rnd() < 0.5 ? -1 : 1
            let spin = way * (0.25 + rnd() * 0.9)
            let flare = 35 + rnd() * 60
            made.append(Grain(x: cos(th) * home, y: sin(th) * home, home: home, deep: deep, ink: min(ink, 5), beat: beat, at: at, big: big, drift: drift, bob: bob, spin: spin, flare: flare, restX: cos(th) * home, restY: sin(th) * home))
        }
        // One colour after another, so the colour is set six times a frame.
        grains = made.sorted { $0.ink < $1.ink }
        for i in grains.indices { grains[i].joins = rnd() }
    }

    private func rnd() -> Double {
        seed = (seed * 16807) % 2_147_483_647
        return Double(seed) / 2_147_483_647
    }

    private static func ease(_ value: inout Double, to goal: Double, by rate: Double) {
        value += (goal - value) * min(1, rate)
    }

    /// Take up a shape: every grain gets a place in it, on its own side, so
    /// the cloud shifts into the shape and does not cross itself to get there.
    private func take(_ shape: CallShape, at t: Double) {
        guard let next = CloudForm(shape) else { return }
        let spots = CloudBody.ordered(next.spots(grains.count), th: { atan2($0.fromY, $0.fromX) }, far: { hypot($0.fromX, $0.fromY) })
        let order = CloudBody.ordered(Array(grains.indices), th: { atan2(self.grains[$0].y, self.grains[$0].x) }, far: { hypot(self.grains[$0].x, self.grains[$0].y) })
        for (place, i) in order.enumerated() { grains[i].spot = spots[place] }
        form = next
        letting = false
        posed = t
        since = t
    }

    /// By the side they are on, and within a narrow slice of it by how far out.
    private static func ordered<T>(_ list: [T], th: (T) -> Double, far: (T) -> Double) -> [T] {
        let round = list.map { (th($0), far($0), $0) }.sorted { $0.0 < $1.0 }
        var out: [T] = []
        out.reserveCapacity(list.count)
        var from = 0
        while from < round.count {
            let to = min(round.count, from + 40)
            out.append(contentsOf: round[from..<to].sorted { $0.1 < $1.1 }.map { $0.2 })
            from = to
        }
        return out
    }

    /// How near to a shape the cloud is just now. A new thing said has its
    /// own shapes; those before are let go of first.
    private func ponder(_ mind: CallMind, thinking: Bool, t: Double, dt: Double, still: Bool) {
        if mind.turn != mindOf {
            mindOf = mind.turn
            turnOf = 0
            letting = form != nil
        }
        if letting, lean < 0.05 || still {
            form = nil
            letting = false
        }
        let shapes = mind.shapes
        if form == nil, thinking, !shapes.isEmpty { take(shapes[turnOf % shapes.count], at: t) }
        // While it speaks in between, the glimpse waits to begin again.
        if !thinking { since = t }
        let u = (t - since) / CloudBody.glimpse
        if form != nil, !letting, u >= 1 {
            turnOf += 1
            since = t
            if shapes.count > 1 { take(shapes[turnOf % shapes.count], at: t) }
        }
        var toward = 0.0
        if form != nil, !letting, thinking { toward = u < CloudBody.there || u >= 1 ? 1 : 0.04 }
        if still { lean = toward } else { CloudBody.ease(&lean, to: toward, by: dt * (toward > lean ? 1.5 : 1.9)) }
    }

    func draw(_ context: inout GraphicsContext, size: CGSize, date: Date, still: Bool, mode: Mode, aim: Double, light: Bool, mind: CallMind) {
        let side = Double(min(size.width, size.height))
        guard side > 0 else { return }
        if began == nil { began = date }
        let t: Double = still ? 12 : date.timeIntervalSince(began ?? date)
        let dt: Double = still ? 0 : min(0.034, max(0, t - last))
        last = t

        // The sound as one number: up at once, down more slowly.
        let heard = max(0, min(1, aim))
        CloudBody.ease(&level, to: heard, by: dt * (heard > level ? 28 : 7))
        let loud: Double = mode == .thinking || mode == .off ? 0 : level
        CloudBody.ease(&energy, to: loud, by: dt * 3)
        CloudBody.ease(&swell, to: loud, by: dt * (loud > swell ? 22 : 5))
        CloudBody.ease(&turn, to: mode == .thinking ? 1 : 0, by: dt * 1.5)
        CloudBody.ease(&glow, to: mode == .off ? 0.4 : 1, by: dt * 2)
        let facing: Double = mode == .speaking ? 1 : mode == .listening ? -1 : 0
        CloudBody.ease(&warm, to: facing, by: dt * 2.5)
        CloudBody.ease(&give, to: facing, by: dt * 2)

        ponder(mind, thinking: mode == .thinking, t: t, dt: dt, still: still)
        let drawn: Double = form.map { 0.35 + 0.65 * $0.affinity } ?? 0
        let joined: Double = form == nil ? 0 : 0.35 + 0.4 * drawn
        let loose = 1 + (1 - drawn) * 2.2
        let bend = 0.008 + 0.022 * (1 - drawn)
        let clear = CloudBody.clear
        form?.pose(t: t, posed: t - posed)

        // Each beat of the sound sends a ripple through the body: outward when
        // Sprite speaks, inward when it hears the person.
        if !still, loud > 0.3, was <= 0.3, t - lastRing > 0.28 {
            lastRing = t
            rings.append(Ring(born: t, strong: 0.45 + loud * 0.55, inward: mode == .listening, wob: rnd() * 6.28))
        }
        was = loud
        rings.removeAll { t - $0.born >= 2.6 }
        var waves: [Wave] = []
        for ring in rings {
            let age = (t - ring.born) / 2.6
            let eased = 1 - pow(1 - age, 1.6)
            let rad = ring.inward ? 0.44 - eased * 0.42 : 0.02 + eased * 0.44
            let amp = sin(min(1, age * 1.15) * Double.pi) * ring.strong
            waves.append(Wave(rad: rad, amp: amp, wob: ring.wob, dir: ring.inward ? -1 : 1))
        }

        // The body wobbles like a drop in no gravity but its own: slow, low
        // swings of its outline, larger when it speaks, stiller when it listens.
        let sway = (1 + energy * 1.6 * max(0, give)) * (1 - turn * 0.55) * (1 + min(0, give) * 0.5)
        let m2 = 0.16 * sin(t * 0.42) * sway
        let p2 = t * 0.11
        let m3 = 0.1 * sin(t * 0.31 + 1.3) * sway
        let p3 = -t * 0.07 + 2
        let m4 = 0.06 * sin(t * 0.53 + 4) * sway
        let p4 = t * 0.05
        let breath = 1 + 0.05 * sin(t * 0.6)
        let reach = 1 + give * 0.09 + swell * (give > 0 ? 0.34 * give : 0.16 * give)
        let whole = breath * reach * (mode == .off ? 0.85 : 1)

        // The colours lean warm when it speaks and cool when it listens.
        let toward: [Double] = warm > 0 ? (light ? [214, 96, 0] : [255, 190, 90]) : (light ? [0, 110, 150] : [120, 215, 235])
        let mix = abs(warm) * 0.62
        var colours: [Color] = []
        for ink in light ? CloudBody.lit : CloudBody.dark {
            let r = (ink[0] + (toward[0] - ink[0]) * mix) / 255
            let g = (ink[1] + (toward[1] - ink[1]) * mix) / 255
            let b = (ink[2] + (toward[2] - ink[2]) * mix) / 255
            colours.append(Color(red: r, green: g, blue: b))
        }
        context.blendMode = light ? .normal : .plusLighter
        // In points a grain is small: it is drawn a little larger than on a page.
        let coarse = max(1.0, 390 / side)
        let drag = exp(-dt * 3.6)
        let body = CloudBody.body
        let hole = CloudBody.hole

        for i in grains.indices {
            var p = grains[i]
            let far = max(1e-6, (p.x * p.x + p.y * p.y).squareRoot())
            let ux = p.x / far
            let uy = p.y / far
            let th = atan2(p.y, p.x)
            // Gravity: back to its own distance, along the outline as it is now.
            // Thinking moves every grain's distance out past the hole.
            let mine: Double = p.joins < joined && p.spot != nil ? lean : 0
            let open = turn * (1 - mine)
            let held = p.home + open * hole * (1 - p.home / (body * 1.15))
            let bobbing = 1 + 0.16 * (1 - open * 0.6) * sin(p.at * 3 + t * p.bob)
            let outline = 1 + m2 * cos(2 * th - p2) + m3 * cos(3 * th - p3) + m4 * cos(4 * th - p4)
            let goal = held * bobbing * whole * outline
            var ar = (goal - far) * 34 * (1 - mine)
            // Round the middle it wanders at its own pace; thinking takes them
            // all round the hole, the inner ones quickest, as round a well.
            let own = p.drift * (0.5 + p.deep) * (1 - open)
            let orbit = open * 0.042 * (hole / max(far, 0.03)).squareRoot() * (0.8 + 0.4 * p.deep)
            let eddy = 0.045 * sin(3 * th + t * 0.5 + p.at) + 0.03 * sin(far * 40 - t * 0.8 + p.at)
            let round = own + orbit + eddy
            // A ripple pushes it as the front passes, and lights it.
            var lit = 0.0
            for wave in waves {
                let rad = wave.rad * (1 + 0.05 * sin(th * 3 + wave.wob) + 0.03 * sin(th * 5 - wave.wob))
                let near = (far - rad) / 0.04
                let bump = exp(-near * near) * wave.amp
                ar += bump * wave.dir * 2.6
                lit += bump
            }
            let free = 6 * (1 - mine * 0.88)
            var ax = ux * ar - uy * round * free
            var ay = uy * ar + ux * round * free
            var run = 1.0
            var fade = 1.0
            var lift = 0.0
            if mine > 0.01, let form, let spot = p.spot {
                let place = form.place(spot, loose: loose, posed: t - posed)
                // The liquid still carries it: the whole shape bends a little, more when the pull is weak.
                let wander = t * p.bob * 2
                let tx = place.x + bend * sin(place.baseY * 9 + t * 0.8) + 0.006 * sin(p.at + wander)
                let ty = place.y + bend * sin(place.baseX * 8 - t * 0.7 + 1) + 0.006 * cos(p.at * 2 + wander)
                // With motion reduced it is at its place at once.
                if still {
                    p.x = tx
                    p.y = ty
                }
                let dx = tx - p.x
                let dy = ty - p.y
                ax += dx * 26 * mine
                ay += dy * 26 * mine
                run = 1 + (place.end - 1) * mine
                // It lights up as it arrives at its place, and stays faint on the way.
                let there = exp(-(dx * dx + dy * dy) / 0.003) * spot.tells
                lift = clear * mine * there * place.end
                fade = 1 - clear * mine * 0.75 * (1 - there)
            } else {
                if still {
                    p.x = p.restX
                    p.y = p.restY
                }
                if form != nil { fade = 1 - lean * (0.3 + 0.62 * clear) }
            }
            p.vx = (p.vx + ax * dt) * drag
            p.vy = (p.vy + ay * dt) * drag
            p.x += p.vx * dt
            p.y += p.vy * dt
            grains[i] = p

            let blink = 0.5 + 0.5 * sin(p.at + t * 6.28 / p.beat)
            // Now and then one flares: a quick bright flash that moves from grain to grain.
            let due = (t / p.flare + p.at).truncatingRemainder(dividingBy: 1)
            let near = max(0, 1 - abs(due - 0.5) * p.flare / 0.35)
            let flare = near * near
            let twinkle = (0.22 + 0.5 * p.deep) * (0.25 + 0.75 * blink * blink * blink)
            let base = twinkle * (1 - lift * 0.5) + lift * 0.5 + flare
            let glowing = glow * (1 + swell * 0.7) * run * (light ? 1 : 1 + lift * 1.1)
            var a = base * glowing + lit * 0.9
            // It thins out toward the edge.
            a *= min(1, max(0, (0.5 - far) / 0.08))
            if a < 0.02 { continue }
            // On a light ground there is no glow to add up: the grains are larger and solid.
            let shown = min(1, light ? 0.3 + a * 1.1 : a) * fade
            let grain = p.big ? 0.0052 : 0.0012 + 0.0022 * p.deep
            let d = side * coarse * grain * (1 + lit * 1.1 + swell * 0.25 + flare * 1.6) * (light ? 1.2 : 1)
            let px = (0.5 + p.x) * Double(size.width)
            let py = (0.5 + p.y) * Double(size.height)
            let colour = colours[p.ink]
            context.opacity = shown
            let spot = CGRect(x: px - d, y: py - d, width: d * 2, height: d * 2)
            context.fill(d < 0.8 ? Path(spot) : Path(ellipseIn: spot), with: .color(colour))
            if flare > 0.25 || (p.big && blink > 0.6) {
                // The brightest ones glint, each at its own angle, turning, with
                // one pair of arms shorter than the other.
                let arm = flare > 0.25 ? d * (1.5 + 2.5 * flare) : d * (2 + 3 * (blink - 0.6) / 0.4)
                let tilt = p.at + t * p.spin
                let cx = cos(tilt) * arm
                let cy = sin(tilt) * arm
                let short = 0.55 + 0.25 * sin(p.at * 5)
                var glint = Path()
                glint.move(to: CGPoint(x: px - cx, y: py - cy))
                glint.addLine(to: CGPoint(x: px + cx, y: py + cy))
                glint.move(to: CGPoint(x: px + cy * short, y: py - cx * short))
                glint.addLine(to: CGPoint(x: px - cy * short, y: py + cx * short))
                context.opacity = min(1, a * (light ? 0.9 : 0.55)) * fade
                context.stroke(glint, with: .color(colour), lineWidth: max(0.5, side * 0.0014))
            }
        }
        context.opacity = 1
    }
}
