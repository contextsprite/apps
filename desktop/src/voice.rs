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
}

impl CallListener for Listener {
    fn event(&self, event: CallEvent) {
        if event == CallEvent::Cut {
            self.waiting.lock().unwrap_or_else(|e| e.into_inner()).clear();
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
        let input = microphone
            .build_input_stream(
                &hears.config(),
                move |sound: &[f32], _: &cpal::InputCallbackInfo| {
                    rate.push(&mono(sound, channels), &mut kept);
                    while kept.len() >= piece {
                        let frame: Vec<f32> = kept.drain(..piece).collect();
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
        let output = speaker
            .build_output_stream(
                &plays.config(),
                move |out: &mut [f32], _: &cpal::OutputCallbackInfo| {
                    let mut waiting = waiting.lock().unwrap_or_else(|e| e.into_inner());
                    let (mut sum, mut count) = (0.0f32, 0usize);
                    for frame in out.chunks_mut(channels.max(1)) {
                        let sample = waiting.pop_front().unwrap_or(0.0);
                        frame.fill(sample);
                        sum += sample * sample;
                        count += 1;
                    }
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
