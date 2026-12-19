//! The natural voice (Kokoro), run natively with ONNX Runtime: several times faster than in the
//! webview, and no browser threading limits. The webview turns text into phonemes and token
//! ids (fast, small) and picks the voice style; this runs the model and returns audio samples.

use ort::session::Session;
use ort::value::Tensor;
use std::sync::{Mutex, OnceLock};
use std::time::Instant;

#[cfg(has_kokoro)]
static MODEL: &[u8] = include_bytes!(concat!(env!("CARGO_MANIFEST_DIR"), "/models/kokoro-q8.onnx"));
#[cfg(not(has_kokoro))]
static MODEL: &[u8] = &[];

pub const SAMPLE_RATE: u32 = 24_000;

#[derive(Default)]
pub struct Tts {
    session: Mutex<Option<Session>>,
}

pub(crate) fn env() -> Result<&'static ort::environment::Environment, String> {
    static ENV: OnceLock<Result<ort::environment::Environment, String>> = OnceLock::new();
    ENV.get_or_init(|| ort::init().with_name("ars-voice").build().map_err(|e| e.to_string()))
        .as_ref()
        .map_err(|e| e.clone())
}

/// Leave CPU headroom for speech recognition, the orb and the visual renderer.
fn threads() -> usize {
    std::thread::available_parallelism().map(|n| n.get()).unwrap_or(4).saturating_sub(2).clamp(1, 4)
}

impl Tts {
    pub fn available() -> bool {
        !MODEL.is_empty()
    }

    fn with_session<T>(&self, f: impl FnOnce(&mut Session) -> Result<T, String>) -> Result<T, String> {
        let mut guard = self.session.lock().map_err(|_| "voice unavailable")?;
        if guard.is_none() {
            if MODEL.is_empty() {
                return Err("the voice model isn't in this build".into());
            }
            let session = Session::builder(env()?)
                .map_err(|e| e.to_string())?
                .with_intra_threads(threads())
                .map_err(|e| e.to_string())?
                .commit_from_memory(MODEL)
                .map_err(|e| e.to_string())?;
            *guard = Some(session);
        }
        f(guard.as_mut().unwrap())
    }

    /// Token ids (with the 0 start/end tokens), a 256-value voice style, and speed -> 24 kHz mono samples.
    pub fn run(&self, ids: &[i64], style: &[f32], speed: f32) -> Result<Vec<f32>, String> {
        if ids.is_empty() || ids.len() > 512 {
            return Err(format!("bad input length {}", ids.len()));
        }
        if style.len() != 256 {
            return Err(format!("voice style must have 256 values, got {}", style.len()));
        }
        let speed = if speed.is_finite() { speed.clamp(0.5, 2.0) } else { 1.0 };
        self.with_session(|s| {
            let ids = Tensor::from_array(([1usize, ids.len()], ids.to_vec())).map_err(|e| e.to_string())?;
            let style = Tensor::from_array(([1usize, 256usize], style.to_vec())).map_err(|e| e.to_string())?;
            let speed = Tensor::from_array(([1usize], vec![speed])).map_err(|e| e.to_string())?;
            let out = s
                .run(ort::inputs!["input_ids" => ids, "style" => style, "speed" => speed])
                .map_err(|e| e.to_string())?;
            let (_, data) = out["waveform"].try_extract_tensor::<f32>().map_err(|e| e.to_string())?;
            Ok(data.to_vec())
        })
    }

    /// Load the model and run one short phrase, so the first real sentence is fast. Returns ms.
    pub fn warm(&self) -> Result<u64, String> {
        let t0 = Instant::now();
        self.run(&[0, 50, 83, 54, 156, 57, 135, 0], &[0.05; 256], 1.0)?;
        Ok(t0.elapsed().as_millis() as u64)
    }
}

/// Samples as little-endian f32 bytes, for a raw (fast) IPC response.
pub fn to_bytes(pcm: &[f32]) -> Vec<u8> {
    let mut out = Vec::with_capacity(pcm.len() * 4);
    for s in pcm {
        out.extend_from_slice(&s.to_le_bytes());
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_bad_inputs_without_loading_anything() {
        let t = Tts::default();
        assert!(t.run(&[], &[0.0; 256], 1.0).is_err());
        assert!(t.run(&[0, 1, 0], &[0.0; 10], 1.0).is_err());
        assert!(t.run(&vec![1; 600], &[0.0; 256], 1.0).is_err());
    }

    #[test]
    fn bytes_round_trip() {
        let b = to_bytes(&[0.5, -1.0]);
        assert_eq!(b.len(), 8);
        assert_eq!(f32::from_le_bytes([b[4], b[5], b[6], b[7]]), -1.0);
    }

    /// With the model in the build (CI), the native voice must speak faster than real time.
    #[cfg(has_kokoro)]
    #[test]
    fn speaks_faster_than_real_time() {
        let t = Tts::default();
        let warm = t.warm().unwrap();
        // ~3 s of speech worth of tokens
        let ids: Vec<i64> = std::iter::once(0).chain((0..120).map(|i| 40 + (i * 7) % 120)).chain(std::iter::once(0)).collect();
        let t0 = Instant::now();
        let pcm = t.run(&ids, &[0.05; 256], 1.0).unwrap();
        let ms = t0.elapsed().as_millis();
        let audio_ms = pcm.len() as u128 * 1000 / SAMPLE_RATE as u128;
        println!("native voice: warm {warm} ms, {ms} ms for {audio_ms} ms of audio, {} threads", threads());
        assert!(audio_ms > 500);
    }
}
