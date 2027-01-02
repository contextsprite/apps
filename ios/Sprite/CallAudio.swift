import AVFoundation
import OSLog

/// The microphone and the speaker of a call. What is heard goes to `send`
/// as the box takes it; the voice is played as it comes. The phone's own
/// voice processing keeps the voice out of the microphone.
final class CallAudio: @unchecked Sendable {
    private let engine = AVAudioEngine()
    private let player = AVAudioPlayerNode()
    /// The voice as it is played, and the microphone as the box takes it.
    private let voice: AVAudioFormat
    private let heard: AVAudioFormat
    private var converter: AVAudioConverter?
    private var running = false
    private let lock = NSLock()
    /// Where what the microphone hears goes.
    var send: ((Data) -> Void)?
    /// How loud the microphone is just now, and the voice in pieces of a
    /// twentieth of a second with the moment each is played.
    private var heardLevel = 0.0
    private var spoken: [(at: TimeInterval, loud: Double)] = []
    private var playhead: TimeInterval = 0
    /// The voice comes at the pace of speech, a piece at a time as it is said.
    /// Nothing of it is in hand then, and a piece that is a little late is a
    /// hole in the sound: so it is held back for a moment before it plays, and
    /// again each time it has run dry.
    private var paced = false
    private static let cushion: TimeInterval = 0.15

    func pace(_ on: Bool) {
        lock.withLock { paced = on }
    }
    /// What the microphone side has seen in this call, for finding out why
    /// nothing is heard: the sound's form, how much came and went on, and
    /// each time the phone stopped the sound and why.
    private var form = "no sound yet"
    private var taps = 0
    private var rawLevel = 0.0
    private var lost = 0
    private var sent = 0
    private var cuts = 0
    private var processed = true
    /// Within one answer: how often the next piece of the voice came after
    /// the one before it had been played out, and the longest wait between two.
    private var holes = 0
    private var latest: TimeInterval = 0
    private var lastPiece: TimeInterval = 0
    /// Whether the voice is played softly, how often it was, and a count that
    /// tells a change of loudness under way that a newer one has taken over.
    private var soft = false
    private var lowers = 0
    private var turns = 0
    private static let softly: Float = 0.25
    private var stops: [String] = []
    private var watching: [NSObjectProtocol] = []
    private static let log = Logger(subsystem: "app.contextsprite", category: "call")

    /// How the microphone side stands, in one line.
    func readout() -> String {
        let going = engine.isRunning
        return lock.withLock { () -> String in
            var line = "\(form) · \(taps) pieces · in \(String(format: "%.3f", rawLevel)) out \(String(format: "%.3f", heardLevel / 9))"
            line += " · sent \(sent / 1000) kB · lost \(lost) · cuts \(cuts) · soft \(lowers) · holes \(holes) · latest \(Int(latest * 1000)) ms · treatment \(processed ? "on" : "off") · engine \(going ? "on" : "OFF")"
            if !stops.isEmpty { line += " · " + stops.suffix(4).joined(separator: ", ") }
            return line
        }
    }

    private func note(_ what: String) {
        Self.log.notice("call sound: \(what, privacy: .public)")
        lock.withLock { stops.append(what) }
    }

    /// How loud what is heard and what is said are at this moment, from 0 to 1.
    func levels() -> (heard: Double, spoken: Double) {
        let now = ProcessInfo.processInfo.systemUptime
        return lock.withLock { () -> (heard: Double, spoken: Double) in
            // What has been played is dropped; the piece playing now is the answer.
            while spoken.count > 1, spoken[1].at <= now { spoken.removeFirst() }
            var said = 0.0
            if let first = spoken.first, first.at <= now, now - first.at < 0.1 { said = first.loud }
            return (heardLevel, said)
        }
    }

    init() {
        voice = AVAudioFormat(commonFormat: .pcmFormatFloat32, sampleRate: Double(callRateOut()), channels: 1, interleaved: false)!
        heard = AVAudioFormat(commonFormat: .pcmFormatInt16, sampleRate: Double(callRateIn()), channels: 1, interleaved: true)!
    }

    func start() throws {
        let session = AVAudioSession.sharedInstance()
        try session.setCategory(.playAndRecord, mode: .voiceChat, options: [.defaultToSpeaker, .allowBluetooth])
        try session.setActive(true)
        let input = engine.inputNode
        try? input.setVoiceProcessingEnabled(true)
        engine.attach(player)
        engine.connect(player, to: engine.mainMixerNode, format: voice)
        let from = input.outputFormat(forBus: 0)
        guard from.sampleRate > 0, from.channelCount > 0 else {
            throw VoiceTrouble.recording
        }
        // The tap takes the microphone's sound in whatever form it comes: with
        // voice processing that form can change when the engine starts.
        input.installTap(onBus: 0, bufferSize: 1024, format: nil) { [weak self] buffer, _ in self?.take(buffer) }
        engine.prepare()
        try engine.start()
        player.play()
        lock.withLock { running = true }
        Self.log.notice("call sound: started, microphone \(from.sampleRate, privacy: .public) Hz \(from.channelCount, privacy: .public) ch")
        watch()
    }

    /// The phone can stop the sound under a call: when what it plays through
    /// or records from changes, when something else takes the sound, or when
    /// its sound service starts again. Each is written down, and the sound is
    /// started again.
    private func watch() {
        let center = NotificationCenter.default
        let session = AVAudioSession.sharedInstance()
        watching.append(center.addObserver(forName: .AVAudioEngineConfigurationChange, object: engine, queue: .main) { [weak self] _ in
            self?.again("setup changed")
        })
        watching.append(center.addObserver(forName: AVAudioSession.interruptionNotification, object: session, queue: .main) { [weak self] told in
            let kind = (told.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt).flatMap { AVAudioSession.InterruptionType(rawValue: $0) }
            if kind == .began {
                self?.note("interrupted")
            } else {
                self?.again("interruption over")
            }
        })
        watching.append(center.addObserver(forName: AVAudioSession.mediaServicesWereResetNotification, object: session, queue: .main) { [weak self] _ in
            self?.again("sound service reset")
        })
        watching.append(center.addObserver(forName: AVAudioSession.routeChangeNotification, object: session, queue: .main) { [weak self] told in
            let why = (told.userInfo?[AVAudioSessionRouteChangeReasonKey] as? UInt) ?? 0
            let to = AVAudioSession.sharedInstance().currentRoute.inputs.first?.portType.rawValue ?? "no input"
            self?.note("route \(why) \(to)")
        })
    }

    /// Start the sound again after the phone stopped it.
    private func again(_ why: String) {
        guard lock.withLock({ running }) else { return }
        guard !engine.isRunning else {
            note(why)
            return
        }
        let input = engine.inputNode
        input.removeTap(onBus: 0)
        input.installTap(onBus: 0, bufferSize: 1024, format: nil) { [weak self] buffer, _ in self?.take(buffer) }
        do {
            try AVAudioSession.sharedInstance().setActive(true)
            engine.prepare()
            try engine.start()
            // The player still counts itself as playing from before the stop, and
            // playing it again does nothing: it is stopped first, as after a cut.
            lock.withLock {
                spoken.removeAll()
                playhead = 0
            }
            player.stop()
            player.play()
            note(why + ": started again")
        } catch {
            note(why + ": could not start again (\(error.localizedDescription))")
        }
    }

    /// For now, to find out what breaks the voice on the phone: the phone's
    /// own treatment of sound in a call (it takes the voice out of what the
    /// microphone hears, and treats what is played too) is switched off or on
    /// in the middle of a call. Off, the microphone may hear the voice.
    func process(_ on: Bool) {
        guard lock.withLock({ running }) else { return }
        let input = engine.inputNode
        input.removeTap(onBus: 0)
        player.stop()
        engine.stop()
        do {
            let session = AVAudioSession.sharedInstance()
            try session.setCategory(.playAndRecord, mode: on ? .voiceChat : .default, options: [.defaultToSpeaker, .allowBluetooth])
            try session.setActive(true)
            try input.setVoiceProcessingEnabled(on)
            input.installTap(onBus: 0, bufferSize: 1024, format: nil) { [weak self] buffer, _ in self?.take(buffer) }
            lock.withLock {
                spoken.removeAll()
                playhead = 0
                processed = on
            }
            engine.prepare()
            try engine.start()
            player.play()
            note("treatment " + (on ? "on" : "off"))
        } catch {
            note("treatment could not be switched (\(error.localizedDescription))")
        }
    }

    /// What the microphone heard, as 16-bit sound at the box's rate.
    private func take(_ piece: AVAudioPCMBuffer) {
        guard let send, piece.frameLength > 0 else { return }
        let was = piece.format
        var raw = 0.0
        if let samples = piece.floatChannelData {
            var sum = 0.0
            for i in 0..<Int(piece.frameLength) {
                let sample = Double(samples[0][i])
                sum += sample * sample
            }
            raw = (sum / Double(piece.frameLength)).squareRoot()
        }
        let kind = was.commonFormat == .pcmFormatFloat32 ? "float" : "form \(was.commonFormat.rawValue)"
        lock.withLock {
            taps += 1
            rawLevel = raw
            form = "\(Int(was.sampleRate)) Hz \(was.channelCount) ch \(kind)"
        }
        // With voice processing the microphone can come as several channels:
        // the first is the voice, and only that one is taken.
        let buffer: AVAudioPCMBuffer
        if was.channelCount > 1, let all = piece.floatChannelData,
           let one = AVAudioFormat(commonFormat: .pcmFormatFloat32, sampleRate: was.sampleRate, channels: 1, interleaved: false),
           let first = AVAudioPCMBuffer(pcmFormat: one, frameCapacity: piece.frameLength), let into = first.floatChannelData {
            first.frameLength = piece.frameLength
            into[0].update(from: all[0], count: Int(piece.frameLength))
            buffer = first
        } else {
            buffer = piece
        }
        // The converter is made for the form the sound really has, and made
        // again if that changes.
        if converter?.inputFormat != buffer.format {
            converter = AVAudioConverter(from: buffer.format, to: heard)
        }
        guard let converter else {
            lock.withLock { lost += 1 }
            return
        }
        let room = AVAudioFrameCount(Double(buffer.frameLength) * heard.sampleRate / buffer.format.sampleRate) + 64
        guard let out = AVAudioPCMBuffer(pcmFormat: heard, frameCapacity: room) else { return }
        var given = false
        var failed: NSError?
        let status = converter.convert(to: out, error: &failed) { _, state in
            if given {
                state.pointee = .noDataNow
                return nil
            }
            given = true
            state.pointee = .haveData
            return buffer
        }
        guard status != .error, out.frameLength > 0, let samples = out.int16ChannelData else {
            lock.withLock { lost += 1 }
            return
        }
        var sum = 0.0
        for i in 0..<Int(out.frameLength) {
            let sample = Double(samples[0][i]) / 32768
            sum += sample * sample
        }
        let loud = min(1, (sum / Double(out.frameLength)).squareRoot() * 9)
        lock.withLock {
            heardLevel = loud
            sent += Int(out.frameLength) * 2
        }
        send(Data(bytes: samples[0], count: Int(out.frameLength) * 2))
    }

    /// More of the voice: 16-bit sound, played after what is already waiting.
    func play(_ pcm: Data) {
        guard lock.withLock({ running }) else { return }
        let count = pcm.count / 2
        guard count > 0,
              let buffer = AVAudioPCMBuffer(pcmFormat: voice, frameCapacity: AVAudioFrameCount(count)),
              let out = buffer.floatChannelData else { return }
        buffer.frameLength = AVAudioFrameCount(count)
        pcm.withUnsafeBytes { raw in
            for i in 0..<count {
                out[0][i] = Float(Int16(littleEndian: raw.loadUnaligned(fromByteOffset: i * 2, as: Int16.self))) / 32768
            }
        }
        // How loud each twentieth of a second of it is, for when it is played.
        let piece = max(1, Int(voice.sampleRate / 20))
        var pieces: [Double] = []
        var from = 0
        while from < count {
            let to = min(count, from + piece)
            var sum = 0.0
            for i in from..<to {
                let sample = Double(out[0][i])
                sum += sample * sample
            }
            pieces.append(min(1, (sum / Double(to - from)).squareRoot() * 7))
            from = to
        }
        let now = ProcessInfo.processInfo.systemUptime
        let held = lock.withLock { () -> Bool in
            // Nothing is playing: a voice at the pace of speech waits a moment first.
            let dry = playhead < now
            // Pieces less than a second apart belong to one answer.
            let since = now - lastPiece
            if lastPiece > 0, since < 1 {
                latest = max(latest, since)
                if dry { holes += 1 }
            }
            lastPiece = now
            if dry { playhead = now }
            let held = dry && paced
            if held { playhead += Self.cushion }
            for loud in pieces {
                spoken.append((playhead, loud))
                playhead += Double(piece) / voice.sampleRate
            }
            return held
        }
        if held {
            let frames = AVAudioFrameCount(voice.sampleRate * Self.cushion)
            if let quiet = AVAudioPCMBuffer(pcmFormat: voice, frameCapacity: frames), let samples = quiet.floatChannelData {
                quiet.frameLength = frames
                samples[0].update(repeating: 0, count: Int(frames))
                player.scheduleBuffer(quiet, completionHandler: nil)
            }
        }
        player.scheduleBuffer(buffer, completionHandler: nil)
    }

    /// The person may be starting to talk: the voice is played softly while
    /// `on`. It gets there and back in a few steps, so that nothing clicks.
    func lower(_ on: Bool) {
        guard lock.withLock({ running }) else { return }
        let turn = lock.withLock { () -> Int in
            soft = on
            turns += 1
            if on { lowers += 1 }
            return turns
        }
        let (from, to) = (player.volume, on ? Self.softly : Float(1))
        for step in 1...6 {
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.01 * Double(step)) { [weak self] in
                guard let self, self.lock.withLock({ self.running && self.turns == turn }) else { return }
                self.player.volume = from + (to - from) * Float(step) / 6
            }
        }
    }

    /// The voice was cut off: what waits to be played is dropped.
    func cut() {
        guard lock.withLock({ running }) else { return }
        lock.withLock {
            spoken.removeAll()
            playhead = 0
            cuts += 1
            soft = false
            turns += 1
        }
        player.stop()
        player.volume = 1
        // Playing on an engine the phone has stopped is an error, not a silence.
        if engine.isRunning { player.play() }
    }

    func stop() {
        let was = lock.withLock { () -> Bool in
            let was = running
            running = false
            return was
        }
        guard was else { return }
        for one in watching { NotificationCenter.default.removeObserver(one) }
        watching.removeAll()
        engine.inputNode.removeTap(onBus: 0)
        player.stop()
        engine.stop()
        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
    }
}
