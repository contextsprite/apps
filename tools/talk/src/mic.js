// The microphone, brought to one channel at 16 kHz and handed on in pieces
// of 20 ms as 16-bit samples.
class Mic extends AudioWorkletProcessor {
  constructor() {
    super()
    this.step = sampleRate / 16000
    this.at = 0
    this.last = 0
    this.kept = []
  }
  process(inputs) {
    const piece = inputs[0] && inputs[0][0]
    if (!piece) return true
    // Sample 0 is the last one of the piece before.
    const value = i => (i === 0 ? this.last : piece[i - 1])
    let at = this.at + 1
    while (at < piece.length) {
      const before = Math.floor(at), part = at - before
      this.kept.push(value(before) + (value(before + 1) - value(before)) * part)
      at += this.step
    }
    this.at = at - 1 - piece.length
    this.last = piece[piece.length - 1]
    while (this.kept.length >= 320) {
      const frame = new Int16Array(320)
      let loud = 0
      for (let i = 0; i < 320; i++) {
        const s = Math.max(-1, Math.min(1, this.kept[i]))
        frame[i] = s * 32767
        loud += s * s
      }
      this.kept.splice(0, 320)
      this.port.postMessage({ frame: frame.buffer, level: Math.sqrt(loud / 320) }, [frame.buffer])
    }
    return true
  }
}
registerProcessor('mic', Mic)
