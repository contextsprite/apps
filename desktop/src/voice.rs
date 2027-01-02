//! A call with the box from this machine: the microphone and the speaker.
//! The sound stays in Rust: the window is only told what happens in the
//! call (the `call` event) and how loud the microphone is.
//!
//! Listening starts only when the person starts a call, and stops with it.

use std::collections::VecDeque;
use std::sync::mpsc::{Sender, channel};
use std::sync::{Arc, Mutex};

use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use serde_json::json;
use sprite_core::call::{Call, CallEvent, CallListener, call_rate_in, call_rate_out};
use tauri::{AppHandle, Emitter};

use crate::{App, said};

/// The call that is on, if one is.
#[derive(Default)]
pub struct Voice(Mutex<Option<On>>);

struct On {
    call: Arc<Call>,
    waiting: Arc<Mutex<VecDeque<f32>>>,
    /// Dropped to let go of the microphone and the speaker.
    _sound: Sender<()>,
}

/// Sound brought from one rate to another, a piece at a time.
pub struct Rate {
    step: f64,
    /// Where the next sample falls, counted from the last one of the piece before.
    at: f64,
    last: f32,
}

impl Rate {
    pub fn new(from: u32, to: u32) -> Self {
        Rate {
            step: from as f64 / to as f64,
            at: 1.0,
            last: 0.0,
        }
    }

    pub fn push(&mut self, piece: &[f32], out: &mut impl Extend<f32>) {
        // Sample 0 is the last of the piece before; this piece starts at 1.
        let value = |i: usize, last: f32| if i == 0 { last } else { piece[i - 1] };
        while self.at < piece.len() as f64 {
            let (before, part) = (self.at.floor() as usize, self.at.fract() as f32);
            let (a, b) = (value(before, self.last), value(before + 1, self.last));
            out.extend([a + (b - a) * part]);
            self.at += self.step;
        }
        if let Some(last) = piece.last() {
            self.last = *last;
            self.at -= piece.len() as f64;
        }
    }
}

/// What a microphone gives, as one channel.
pub fn mono(sound: &[f32], channels: usize) -> Vec<f32> {
    sound
        .chunks(channels.max(1))
        .map(|frame| frame.iter().sum::<f32>() / frame.len() as f32)
        .collect()
}

/// Samples as the bytes a call carries, and back.
pub fn to_bytes(sound: &[f32]) -> Vec<u8> {
    sound
        .iter()
        .flat_map(|s| ((s.clamp(-1.0, 1.0) * i16::MAX as f32) as i16).to_le_bytes())
        .collect()
}

pub fn from_bytes(pcm: &[u8]) -> Vec<f32> {
    pcm.as_chunks::<2>().0.iter().map(|b| i16::from_le_bytes(*b) as f32 / i16::MAX as f32).collect()
}

/// How loud a piece of sound is, from 0 to 1.
pub fn level(sound: &[f32]) -> f32 {
    if sound.is_empty() {
        return 0.0;
    }
    (sound.iter().map(|s| s * s).sum::<f32>() / sound.len() as f32).sqrt().min(1.0)
}

/// A voice that comes at the pace of speech, a piece at a time as it is
/// said, leaves nothing in hand: a piece that is a little late is a hole in
/// the sound. Such a voice is held back for a moment before it plays, and
/// again each time it has run dry. A voice that comes faster than it is
/// spoken is not held back at all.
pub struct Cushion {
    /// How much has to wait before playing starts, and for how long a little
    /// that waits is held when no more comes: both in samples at the speaker's rate.
    need: usize,
    patience: usize,
    /// Nothing is playing: what waits is being gathered.
    dry: bool,
    /// How much waited at the last look, and for how long it has not grown.
    seen: usize,
    still: usize,
}

/// How loud the voice is played: softly while the person may be starting to
/// talk, and it gets there and back over a moment, not at once, so that
/// nothing clicks.
pub struct Loudness {
    now: f32,
    step: f32,
}

/// How loud the voice is when it is played softly.
pub const SOFT: f32 = 0.25;

impl Loudness {
    pub fn new(rate: u32) -> Self {
        // From full to soft in 60 ms.
        Loudness {
            now: 1.0,
            step: (1.0 - SOFT) / (rate as f32 * 0.06),
        }
    }

    /// How loud the next sample is.
    pub fn next(&mut self, soft: bool) -> f32 {
        let to = if soft { SOFT } else { 1.0 };
        self.now = if self.now < to {
            (self.now + self.step).min(to)
        } else {
            (self.now - self.step).max(to)
        };
        self.now
    }
}

/// Whether the voice of this maker comes at the pace of speech.
pub fn paced(provider: &str) -> bool {
    provider == "OpenAI"
}

impl Cushion {
    pub fn new(rate: u32) -> Self {
        Cushion {
            need: rate as usize * 150 / 1000,
            patience: rate as usize * 300 / 1000,
            dry: true,
            seen: 0,
            still: 0,
        }
    }

    /// Whether the speaker may take from what waits, now that it wants
    /// `wanted` samples and `waiting` are there.
    pub fn plays(&mut self, paced: bool, waiting: usize, wanted: usize) -> bool {
        if !paced {
            self.dry = waiting == 0;
            return true;
        }
        if waiting == 0 {
            (self.dry, self.seen, self.still) = (true, 0, 0);
            return false;
        }
        if self.dry {
            // The last of what is said is shorter than the cushion: it is not kept waiting for more.
            self.still = if waiting > self.seen { 0 } else { self.still + wanted };
            self.seen = waiting;
            if waiting >= self.need || self.still >= self.patience {
                (self.dry, self.seen, self.still) = (false, 0, 0);
            }
        }
        !self.dry
    }
}

/// The sound the canceller works on at a time: 10 ms at the call's rate towards the box.
pub const ECHO_FRAME: usize = 160;

/// Keeps the voice out of the microphone. On a speaker the microphone hears
/// the voice too, and the box would take that for the person talking over it.
/// This is told what is played and takes it out of what is heard; the person
/// talking over the voice still comes through.
pub struct Echo {
    canceller: sonora::AudioProcessing,
    /// What was played and does not fill a frame yet.
    kept: Vec<f32>,
    /// Frames for which the voice still counts as playing, after its last sound.
    playing: u32,
    /// Frames of the voice the canceller has had to learn the room from.
    learned: u32,
}

/// How much of the voice the canceller needs before it is trusted: three seconds.
const LEARNING: u32 = 300;

impl Echo {
    pub fn new() -> Self {
        let sound = sonora::StreamConfig::new(ECHO_FRAME as u32 * 100, 1);
        let canceller = sonora::AudioProcessing::builder()
            .config(sonora::Config {
                echo_canceller: Some(sonora::config::EchoCanceller::default()),
                ..Default::default()
            })
            .capture_config(sound)
            .render_config(sound)
            .build();
        Echo {
            canceller,
            kept: Vec::new(),
            playing: 0,
            learned: 0,
        }
    }

    /// What went to the speaker just now, as one channel at the call's rate.
    pub fn played(&mut self, sound: &[f32]) {
        self.kept.extend_from_slice(sound);
        let mut unused = [0.0f32; ECHO_FRAME];
        let whole = self.kept.len() / ECHO_FRAME * ECHO_FRAME;
        for frame in self.kept[..whole].as_chunks::<ECHO_FRAME>().0 {
            // The room goes on sounding for a moment after the voice stops.
            if level(frame) > 0.001 {
                self.playing = 30;
                self.learned = (self.learned + 1).min(LEARNING);
            } else {
                self.playing = self.playing.saturating_sub(1);
            }
            let _ = self.canceller.process_render_f32(&[frame.as_slice()], &mut [&mut unused]);
        }
        self.kept.drain(..whole);
    }

    /// Take the voice out of a frame the microphone heard.
    pub fn heard(&mut self, frame: &mut [f32]) {
        let mut clean = [0.0f32; ECHO_FRAME];
        if frame.len() != ECHO_FRAME || self.canceller.process_capture_f32(&[&*frame], &mut [&mut clean]).is_err() {
            return;
        }
        // The canceller learns the room from the first seconds of the voice and
        // lets pieces of it through meanwhile: for that long the microphone is
        // shut while the voice plays. After that, a frame of which less than
        // half is left was the voice and nothing else: it is silence.
        if self.playing > 0 && (self.learned < LEARNING || level(&clean) < level(frame) * 0.5) {
            clean.fill(0.0);
        }
        frame.copy_from_slice(&clean);
    }
}

impl Default for Echo {
    fn default() -> Self {
        Self::new()
    }
}

/// What the window is told of a call.
fn told(event: &CallEvent) -> serde_json::Value {
    match event {
        CallEvent::Ready { provider, model } => json!({ "kind": "ready", "provider": provider, "model": model }),
        CallEvent::Listening => json!({ "kind": "listening" }),
        CallEvent::Thinking => json!({ "kind": "thinking" }),
        CallEvent::Speaking { after_ms } => json!({ "kind": "speaking", "after_ms": after_ms }),
        CallEvent::Heard { text, last } => json!({ "kind": "heard", "text": text, "last": last }),
        CallEvent::Said { text } => json!({ "kind": "said", "text": text }),
        CallEvent::Cut => json!({ "kind": "cut" }),
        CallEvent::Lower { on } => json!({ "kind": "lower", "on": on }),
        CallEvent::Shape { shape } => {
            let parts: Vec<_> = shape
                .parts
                .iter()
                .map(|p| {
                    json!({
                        "path": p.path.iter().map(|at| [at.x, at.y]).collect::<Vec<_>>(), "wide": p.wide, "closed": p.closed, "fill": p.fill,
                        "flow": p.flow, "sway": p.sway, "pulse": p.pulse, "turn": p.turn, "about": p.about.map(|at| [at.x, at.y]),
                    })
                })
                .collect();
            json!({ "kind": "shape", "like": shape.like, "affinity": shape.affinity, "parts": parts })
        }
        CallEvent::Failed { why } => json!({ "kind": "failed", "why": why }),
        CallEvent::Ended => json!({ "kind": "ended" }),
    }
}

/// The call's side of this machine: the voice goes to the speaker, the rest to the window.
struct Listener {
    app: AppHandle,
    waiting: Arc<Mutex<VecDeque<f32>>>,
    /// The voice at the speaker's rate; set once the speaker is open.
    rate: Mutex<Option<Rate>>,
    /// The voice comes at the pace of speech, and is held back a moment before it plays.
    paced: Arc<std::sync::atomic::AtomicBool>,
    /// The person may be starting to talk: the voice is played softly.
    soft: Arc<std::sync::atomic::AtomicBool>,
}

impl CallListener for Listener {
    fn event(&self, event: CallEvent) {
        if let CallEvent::Ready { provider, .. } = &event {
            self.paced.store(paced(provider), std::sync::atomic::Ordering::Relaxed);
        }
        if let CallEvent::Lower { on } = &event {
            self.soft.store(*on, std::sync::atomic::Ordering::Relaxed);
        }
        if event == CallEvent::Cut {
            self.waiting.lock().unwrap_or_else(|e| e.into_inner()).clear();
            self.soft.store(false, std::sync::atomic::Ordering::Relaxed);
        }
        if event == CallEvent::Ended {
            // The microphone and the speaker are let go of with the call.
            use tauri::Manager;
            self.app.state::<Voice>().0.lock().unwrap_or_else(|e| e.into_inner()).take();
        }
        let _ = self.app.emit("call", told(&event));
    }

    fn sound(&self, pcm: Vec<u8>) {
        let mut out = Vec::new();
        if let Some(rate) = self.rate.lock().unwrap_or_else(|e| e.into_inner()).as_mut() {
            rate.push(&from_bytes(&pcm), &mut out);
        }
        self.waiting.lock().unwrap_or_else(|e| e.into_inner()).extend(out);
    }
}

/// Open the microphone and the speaker and keep them until `done` is dropped.
/// They live on a thread of their own: a stream cannot move between threads.
fn sound(app: AppHandle, call: Arc<Call>, listener: Arc<Listener>, done: std::sync::mpsc::Receiver<()>, opened: Sender<Result<(), String>>) {
    let open = || -> Result<(cpal::Stream, cpal::Stream), String> {
        let host = cpal::default_host();
        let microphone = host.default_input_device().ok_or("No microphone was found.")?;
        let speaker = host.default_output_device().ok_or("No speaker was found.")?;
        let hears = microphone
            .default_input_config()
            .map_err(|e| format!("The microphone could not be opened: {e}"))?;
        let plays = speaker.default_output_config().map_err(|e| format!("The speaker could not be opened: {e}"))?;
        if hears.sample_format() != cpal::SampleFormat::F32 || plays.sample_format() != cpal::SampleFormat::F32 {
            return Err("This machine's sound is in a form Sprite cannot use yet.".into());
        }

        // The microphone: one channel, at the call's rate, handed on in pieces of 20 ms.
        let channels = hears.channels() as usize;
        let mut rate = Rate::new(hears.sample_rate().0, call_rate_in());
        let mut kept = Vec::<f32>::new();
        let piece = call_rate_in() as usize / 50;
        let mut shown = std::time::Instant::now();
        // How loud the voice is as it is played, for the window to show beside the microphone's.
        let voiced = Arc::new(std::sync::atomic::AtomicU32::new(0));
        let said = voiced.clone();
        // What is played is taken out of what is heard.
        let echo = Arc::new(Mutex::new(Echo::new()));
        let hearing = echo.clone();
        let input = microphone
            .build_input_stream(
                &hears.config(),
                move |sound: &[f32], _: &cpal::InputCallbackInfo| {
                    rate.push(&mono(sound, channels), &mut kept);
                    while kept.len() >= piece {
                        let mut frame: Vec<f32> = kept.drain(..piece).collect();
                        {
                            let mut echo = hearing.lock().unwrap_or_else(|e| e.into_inner());
                            for part in frame.as_chunks_mut::<ECHO_FRAME>().0 {
                                echo.heard(part);
                            }
                        }
                        if shown.elapsed().as_millis() >= 40 {
                            shown = std::time::Instant::now();
                            let voice = f32::from_bits(said.load(std::sync::atomic::Ordering::Relaxed));
                            let _ = app.emit("call-level", (level(&frame), voice));
                        }
                        call.sound(to_bytes(&frame));
                    }
                },
                |_| {},
                None,
            )
            .map_err(|e| format!("The microphone could not be opened: {e}"))?;

        // The speaker: what waits is played, and silence when nothing does.
        let channels = plays.channels() as usize;
        *listener.rate.lock().unwrap_or_else(|e| e.into_inner()) = Some(Rate::new(call_rate_out(), plays.sample_rate().0));
        let waiting = listener.waiting.clone();
        let paced = listener.paced.clone();
        let mut cushion = Cushion::new(plays.sample_rate().0);
        let soft = listener.soft.clone();
        let mut loudness = Loudness::new(plays.sample_rate().0);
        let mut back = Rate::new(plays.sample_rate().0, call_rate_in());
        let (mut played, mut told) = (Vec::<f32>::new(), Vec::<f32>::new());
        let output = speaker
            .build_output_stream(
                &plays.config(),
                move |out: &mut [f32], _: &cpal::OutputCallbackInfo| {
                    let (mut sum, mut count) = (0.0f32, 0usize);
                    played.clear();
                    {
                        let mut waiting = waiting.lock().unwrap_or_else(|e| e.into_inner());
                        let wanted = out.len() / channels.max(1);
                        let plays = cushion.plays(paced.load(std::sync::atomic::Ordering::Relaxed), waiting.len(), wanted);
                        let soft = soft.load(std::sync::atomic::Ordering::Relaxed);
                        for frame in out.chunks_mut(channels.max(1)) {
                            let sample = if plays { waiting.pop_front().unwrap_or(0.0) } else { 0.0 } * loudness.next(soft);
                            frame.fill(sample);
                            played.push(sample);
                            sum += sample * sample;
                            count += 1;
                        }
                    }
                    // The canceller is told what the speaker was given, at the microphone's rate.
                    told.clear();
                    back.push(&played, &mut told);
                    echo.lock().unwrap_or_else(|e| e.into_inner()).played(&told);
                    let loud = if count == 0 { 0.0 } else { (sum / count as f32).sqrt().min(1.0) };
                    voiced.store(loud.to_bits(), std::sync::atomic::Ordering::Relaxed);
                },
                |_| {},
                None,
            )
            .map_err(|e| format!("The speaker could not be opened: {e}"))?;
        input.play().map_err(|e| format!("The microphone could not be started: {e}"))?;
        output.play().map_err(|e| format!("The speaker could not be started: {e}"))?;
        Ok((input, output))
    };
    match open() {
        Ok(streams) => {
            let _ = opened.send(Ok(()));
            // Until the call lets go.
            let _ = done.recv();
            drop(streams);
        }
        Err(why) => {
            let _ = opened.send(Err(why));
        }
    }
}

/// Start a call in a conversation. One at a time.
#[tauri::command]
pub async fn call_start(handle: AppHandle, app: tauri::State<'_, App>, voice: tauri::State<'_, Voice>, thread: String) -> Result<(), String> {
    if voice.0.lock().unwrap_or_else(|e| e.into_inner()).is_some() {
        return Err("A call is already on.".into());
    }
    let waiting = Arc::new(Mutex::new(VecDeque::new()));
    let listener = Arc::new(Listener {
        app: handle.clone(),
        waiting: waiting.clone(),
        rate: Mutex::new(None),
        paced: Arc::default(),
        soft: Arc::default(),
    });
    let (sprite, ears) = (app.sprite.clone(), listener.clone());
    let call = tauri::async_runtime::spawn_blocking(move || sprite.call(thread, ears).map_err(said))
        .await
        .map_err(|e| e.to_string())??;
    let (keep, done) = channel();
    let (opened, open) = channel();
    let heard = call.clone();
    std::thread::Builder::new()
        .name("sprite-call-sound".into())
        .spawn(move || sound(handle, heard, listener, done, opened))
        .map_err(|e| e.to_string())?;
    match open.recv().map_err(|e| e.to_string())? {
        Ok(()) => {
            *voice.0.lock().unwrap_or_else(|e| e.into_inner()) = Some(On { call, waiting, _sound: keep });
            Ok(())
        }
        Err(why) => {
            call.end();
            Err(why)
        }
    }
}

/// Switch the microphone off or on.
#[tauri::command]
pub fn call_mute(voice: tauri::State<'_, Voice>, on: bool) {
    if let Some(now) = voice.0.lock().unwrap_or_else(|e| e.into_inner()).as_ref() {
        now.call.mute(on);
    }
}

/// Stop the voice at once: what waits to be played is dropped first.
#[tauri::command]
pub fn call_interrupt(voice: tauri::State<'_, Voice>) {
    if let Some(now) = voice.0.lock().unwrap_or_else(|e| e.into_inner()).as_ref() {
        now.waiting.lock().unwrap_or_else(|e| e.into_inner()).clear();
        now.call.interrupt();
    }
}

/// Hang up.
#[tauri::command]
pub fn call_end(voice: tauri::State<'_, Voice>) {
    if let Some(now) = voice.0.lock().unwrap_or_else(|e| e.into_inner()).take() {
        now.call.end();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sound_changes_rate_the_same_however_it_is_cut() {
        // A slow wave at 48 kHz, brought to 16 kHz: a third of the samples, the same wave.
        let wave: Vec<f32> = (0..4800).map(|i| (i as f32 * 0.01).sin()).collect();
        let mut whole = Vec::new();
        Rate::new(48_000, 16_000).push(&wave, &mut whole);
        assert_eq!(whole.len(), 1600);
        for (i, sample) in whole.iter().enumerate() {
            assert!((sample - (i as f32 * 0.03).sin()).abs() < 0.001, "sample {i}");
        }
        for size in [1, 7, 480, 1000] {
            let (mut rate, mut pieces) = (Rate::new(48_000, 16_000), Vec::new());
            for piece in wave.chunks(size) {
                rate.push(piece, &mut pieces);
            }
            assert_eq!(pieces, whole, "in pieces of {size}");
        }
        // And up, as the voice goes to a speaker: 24 kHz to 48 kHz and to 44.1 kHz.
        let mut up = Vec::new();
        Rate::new(24_000, 48_000).push(&wave, &mut up);
        // Nothing is made up past the last sample: two short of double.
        assert_eq!(up.len(), 9598);
        assert!((up[1001] - (500.5f32 * 0.01).sin()).abs() < 0.001);
        let mut odd = Vec::new();
        Rate::new(24_000, 44_100).push(&wave, &mut odd);
        assert!((odd.len() as i64 - 8820).abs() <= 1);
    }

    /// Noise that is the same on every run, loud and quiet in turns as speech is.
    fn noise(count: usize, seed: u32) -> Vec<f32> {
        let mut state = seed;
        (0..count)
            .map(|i| {
                state = state.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
                let loud = if (i / 4000) % 3 == 2 { 0.05 } else { 0.4 };
                ((state >> 8) as f32 / (1u32 << 24) as f32 - 0.5) * loud
            })
            .collect()
    }

    #[test]
    fn the_voice_is_kept_out_of_the_microphone_and_the_person_is_not() {
        // The voice on the speaker, and the microphone hearing it 20 ms later at a third
        // of its strength. For the last two seconds of eight the person talks over it.
        let voice = noise(16_000 * 8, 7);
        let person: Vec<f32> = (0..16_000 * 2).map(|i| (i as f32 * 0.09).sin() * 0.2).collect();
        let talks = 16_000 * 6;
        let mut echo = Echo::new();
        let (mut before, mut after) = (Vec::new(), Vec::new());
        for (n, played) in voice.chunks(ECHO_FRAME).enumerate() {
            echo.played(played);
            let mut frame: Vec<f32> = (0..ECHO_FRAME)
                .map(|i| {
                    let at = n * ECHO_FRAME + i;
                    let heard = if at >= 320 { voice[at - 320] * 0.3 } else { 0.0 };
                    heard + if at >= talks { person[at - talks] } else { 0.0 }
                })
                .collect();
            before.extend_from_slice(&frame);
            echo.heard(&mut frame);
            after.extend(frame);
        }
        // While it learns the room nothing of the voice is left, and little after.
        assert_eq!(level(&after[..16_000 * 3]), 0.0);
        assert!(level(&after[16_000 * 3..talks]) < level(&before[16_000 * 3..talks]) * 0.03);
        // The person is still heard while the voice plays.
        assert!(level(&after[talks..]) > 0.2 * 0.707 * 0.5, "{}", level(&after[talks..]));

        // With nothing playing, what the microphone hears goes through as it is.
        let mut echo = Echo::new();
        let mut heard = Vec::new();
        for piece in person.chunks(ECHO_FRAME) {
            echo.played(&[0.0; ECHO_FRAME]);
            let mut frame = piece.to_vec();
            echo.heard(&mut frame);
            heard.extend(frame);
        }
        assert!(level(&heard[16_000..]) > 0.2 * 0.707 * 0.7, "{}", level(&heard[16_000..]));
    }

    #[test]
    fn a_frame_is_ten_milliseconds_of_the_call() {
        assert_eq!(ECHO_FRAME as u32 * 100, call_rate_in());
        assert_eq!(call_rate_in() as usize / 50 % ECHO_FRAME, 0);
    }

    /// By hand, with a real speaker and microphone: plays a voice (32-bit samples at the
    /// call's rate from the box, in the file `SPRITE_ECHO_VOICE`) twice, and writes what
    /// the microphone heard and what would go to the box beside it, as `.heard` and `.sent`.
    ///   cargo test -p sprite-desktop a_real_speaker -- --ignored --nocapture
    #[test]
    #[ignore]
    fn a_real_speaker_and_microphone() {
        let path = std::env::var("SPRITE_ECHO_VOICE").expect("SPRITE_ECHO_VOICE");
        let voice: Vec<f32> = std::fs::read(&path)
            .unwrap()
            .as_chunks::<4>()
            .0
            .iter()
            .map(|b| f32::from_le_bytes(*b))
            .collect();
        let host = cpal::default_host();
        let (microphone, speaker) = (host.default_input_device().unwrap(), host.default_output_device().unwrap());
        let (hears, plays) = (microphone.default_input_config().unwrap(), speaker.default_output_config().unwrap());
        let echo = Arc::new(Mutex::new(Echo::new()));
        let waiting = Arc::new(Mutex::new(VecDeque::<f32>::new()));
        let heard = Arc::new(Mutex::new((Vec::<f32>::new(), Vec::<f32>::new())));

        let (hearing, both) = (echo.clone(), heard.clone());
        let channels = hears.channels() as usize;
        let mut rate = Rate::new(hears.sample_rate().0, call_rate_in());
        let mut kept = Vec::<f32>::new();
        let input = microphone
            .build_input_stream(
                &hears.config(),
                move |sound: &[f32], _: &cpal::InputCallbackInfo| {
                    rate.push(&mono(sound, channels), &mut kept);
                    while kept.len() >= ECHO_FRAME {
                        let mut frame: Vec<f32> = kept.drain(..ECHO_FRAME).collect();
                        let mut both = both.lock().unwrap();
                        both.0.extend_from_slice(&frame);
                        hearing.lock().unwrap().heard(&mut frame);
                        both.1.extend(frame);
                    }
                },
                |_| {},
                None,
            )
            .unwrap();
        let (queue, channels) = (waiting.clone(), plays.channels() as usize);
        let mut back = Rate::new(plays.sample_rate().0, call_rate_in());
        let output = speaker
            .build_output_stream(
                &plays.config(),
                move |out: &mut [f32], _: &cpal::OutputCallbackInfo| {
                    let mut played = Vec::new();
                    for frame in out.chunks_mut(channels.max(1)) {
                        let sample = queue.lock().unwrap().pop_front().unwrap_or(0.0);
                        frame.fill(sample);
                        played.push(sample);
                    }
                    let mut told = Vec::new();
                    back.push(&played, &mut told);
                    echo.lock().unwrap().played(&told);
                },
                |_| {},
                None,
            )
            .unwrap();
        input.play().unwrap();
        output.play().unwrap();
        let seconds = voice.len() as u64 / call_rate_out() as u64 + 2;
        for _ in 0..2 {
            std::thread::sleep(std::time::Duration::from_secs(1));
            let mut up = Vec::new();
            Rate::new(call_rate_out(), plays.sample_rate().0).push(&voice, &mut up);
            waiting.lock().unwrap().extend(up);
            std::thread::sleep(std::time::Duration::from_secs(seconds));
        }
        drop((input, output));
        let both = heard.lock().unwrap();
        let half = both.0.len() / 2;
        println!("first time:  heard {:.5}, sent {:.5}", level(&both.0[..half]), level(&both.1[..half]));
        println!("second time: heard {:.5}, sent {:.5}", level(&both.0[half..]), level(&both.1[half..]));
        std::fs::write(format!("{path}.heard"), to_bytes(&both.0)).unwrap();
        std::fs::write(format!("{path}.sent"), to_bytes(&both.1)).unwrap();
    }

    #[test]
    fn what_was_played_reaches_the_canceller_however_it_is_cut() {
        // Pieces that are no whole number of frames are kept until a frame is full.
        let mut echo = Echo::new();
        for piece in noise(1000, 3).chunks(7) {
            echo.played(piece);
        }
        assert_eq!(echo.kept.len(), 1000 % ECHO_FRAME);
    }

    #[test]
    fn the_voice_gets_soft_and_loud_again_over_a_moment() {
        let mut loudness = Loudness::new(48_000);
        assert_eq!(loudness.next(false), 1.0);
        // Softer with each sample, and soft after 60 ms.
        let first = loudness.next(true);
        assert!(first < 1.0 && first > 0.99);
        let after = (0..2880).map(|_| loudness.next(true)).last().unwrap();
        assert!((after - SOFT).abs() < 1e-3, "{after}");
        assert_eq!(loudness.next(true), SOFT);
        // And back the same way.
        assert!(loudness.next(false) > SOFT);
        let back = (0..2880).map(|_| loudness.next(false)).last().unwrap();
        assert_eq!(back, 1.0);
    }

    #[test]
    fn a_voice_at_the_pace_of_speech_is_held_back_a_moment() {
        // At 48 kHz the cushion is 7200 samples; the speaker asks for 480 at a time.
        let mut cushion = Cushion::new(48_000);
        assert!(!cushion.plays(true, 0, 480));
        // One piece of a tenth of a second is not enough; two are.
        assert!(!cushion.plays(true, 4800, 480));
        assert!(cushion.plays(true, 9600, 480));
        // Once it plays it goes on, down to the last sample.
        assert!(cushion.plays(true, 4800, 480));
        assert!(cushion.plays(true, 100, 480));
        // Run dry, it gathers again.
        assert!(!cushion.plays(true, 0, 480));
        assert!(!cushion.plays(true, 4800, 480));
        assert!(cushion.plays(true, 7200, 480));
    }

    #[test]
    fn the_last_of_what_is_said_is_not_kept_waiting() {
        // Less than the cushion waits and no more comes: after 300 ms it is played.
        let mut cushion = Cushion::new(48_000);
        let held = (0..100).take_while(|_| !cushion.plays(true, 1000, 480)).count();
        assert_eq!(held, 14_400 / 480);
        // While more keeps coming, it waits for the cushion to fill.
        let mut cushion = Cushion::new(48_000);
        for waiting in (100..7200).step_by(100) {
            assert!(!cushion.plays(true, waiting, 480), "{waiting}");
        }
        assert!(cushion.plays(true, 7200, 480));
    }

    #[test]
    fn a_voice_that_comes_faster_than_speech_is_not_held_back() {
        let mut cushion = Cushion::new(48_000);
        assert!(cushion.plays(false, 1, 480));
        assert!(cushion.plays(false, 0, 480));
        assert!(paced("OpenAI"));
        assert!(!paced("Mistral"));
    }

    #[test]
    fn sound_goes_to_bytes_and_back() {
        assert_eq!(mono(&[0.5, -0.5, 1.0, 0.0], 2), [0.0, 0.5]);
        let bytes = to_bytes(&[0.0, 1.0, -1.0, 2.0, 0.5]);
        assert_eq!(bytes.len(), 10);
        let back = from_bytes(&bytes);
        assert_eq!(&back[..4], [0.0, 1.0, -1.0, 1.0]);
        assert!((back[4] - 0.5).abs() < 0.001);
        assert_eq!(level(&[]), 0.0);
        assert!((level(&[0.5, -0.5]) - 0.5).abs() < 0.001);
    }
}
