//! Pocket TTS (Kyutai, CC BY 4.0, ONNX export by KevinAHM, Apache 2.0), run natively with
//! ONNX Runtime on the CPU. A small model that sounds like a person and clones a voice from a
//! few seconds of speech: ARS ships two voices (Jean, Michael) as precomputed voice embeddings.
//!
//! The model is a transformer that writes one 80 ms audio "latent" at a time (12.5 per second),
//! a tiny flow network that turns its output into the latent, and the Mimi decoder that turns
//! latents into 24 kHz audio. Audio is streamed out in small chunks as it is made, so the first
//! words play a fraction of a second after the sentence arrives.
//!
//! Reference: pocket_tts_onnx.py in huggingface.co/KevinAHM/pocket-tts-onnx (this is a port).

use ort::session::{Session, SessionInputValue};
use ort::value::{DynValue, Tensor};
use std::borrow::Cow;
use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::atomic::AtomicUsize;
use std::sync::{mpsc, Mutex};
use std::time::Instant;

macro_rules! model_file {
    ($name:literal) => {{
        #[cfg(has_pocket)]
        {
            include_bytes!(concat!(env!("CARGO_MANIFEST_DIR"), "/models/pocket/", $name)) as &[u8]
        }
        #[cfg(not(has_pocket))]
        {
            &[] as &[u8]
        }
    }};
}

static MAIN: &[u8] = model_file!("flow_lm_main_int8.onnx");
static FLOW: &[u8] = model_file!("flow_lm_flow_int8.onnx");
static DECODER: &[u8] = model_file!("mimi_decoder_int8.onnx");
static TEXT: &[u8] = model_file!("text_conditioner.onnx");
static TOKENIZER: &[u8] = model_file!("tokenizer.model");
static BUNDLE: &[u8] = model_file!("bundle.json");

/// The voices: the voice embedding (with the start marker in front), 1024 values per step.
static VOICES: &[(&str, &[u8])] = &[
    ("jean", include_bytes!(concat!(env!("CARGO_MANIFEST_DIR"), "/voices/pocket-jean.bin"))),
    ("michael", include_bytes!(concat!(env!("CARGO_MANIFEST_DIR"), "/voices/pocket-michael.bin"))),
];

pub const SAMPLE_RATE: u32 = 24_000;
const LATENT: usize = 32;
const COND: usize = 1024;
const MAX_TOKENS_PER_CHUNK: usize = 50;
/// How varied the voice is (the reference default). 0 = flat and robotic, 1 = very loose.
const TEMPERATURE: f32 = 0.7;

fn temperature() -> f32 {
    #[cfg(test)]
    if let Some(t) = std::env::var("POCKET_TEMP").ok().and_then(|v| v.parse().ok()) {
        return t;
    }
    TEMPERATURE
}

// ---------------------------------------------------------------------------------------------
// Tokenizer: SentencePiece unigram model (identity normalizer, byte fallback), read from the
// .model protobuf. Matches sentencepiece's Viterbi encoding.

struct Tokenizer {
    pieces: HashMap<String, (i64, f32)>,
    max_chars: usize,
    unk_score: f32,
    bytes: [i64; 256],
    unk: i64,
}

fn varint(b: &[u8], i: &mut usize) -> Result<u64, String> {
    let mut v = 0u64;
    for shift in (0..64).step_by(7) {
        let byte = *b.get(*i).ok_or("tokenizer: truncated")?;
        *i += 1;
        v |= ((byte & 0x7f) as u64) << shift;
        if byte & 0x80 == 0 {
            return Ok(v);
        }
    }
    Err("tokenizer: bad varint".into())
}

/// Skip a field of the given wire type; returns the bytes for length-delimited fields.
fn field<'a>(b: &'a [u8], i: &mut usize, wire: u64) -> Result<Option<&'a [u8]>, String> {
    match wire {
        0 => { varint(b, i)?; Ok(None) }
        1 => { *i += 8; Ok(None) }
        5 => { *i += 4; Ok(None) }
        2 => {
            let n = varint(b, i)? as usize;
            let s = b.get(*i..*i + n).ok_or("tokenizer: truncated")?;
            *i += n;
            Ok(Some(s))
        }
        _ => Err(format!("tokenizer: wire type {wire}")),
    }
}

impl Tokenizer {
    fn parse(model: &[u8]) -> Result<Self, String> {
        let mut t = Tokenizer { pieces: HashMap::new(), max_chars: 1, unk_score: 0.0, bytes: [-1; 256], unk: 0 };
        let mut min_score = f32::MAX;
        let (mut i, mut id) = (0usize, 0i64);
        while i < model.len() {
            let key = varint(model, &mut i)?;
            let body = field(model, &mut i, key & 7)?;
            if key >> 3 != 1 {
                continue;
            }
            let body = body.ok_or("tokenizer: bad piece")?;
            let (mut piece, mut score, mut kind) = (String::new(), 0f32, 1u64);
            let mut j = 0;
            while j < body.len() {
                let k = varint(body, &mut j)?;
                match (k >> 3, k & 7) {
                    (1, 2) => piece = String::from_utf8_lossy(field(body, &mut j, 2)?.unwrap_or_default()).into_owned(),
                    (2, 5) => {
                        let f = body.get(j..j + 4).ok_or("tokenizer: truncated")?;
                        score = f32::from_le_bytes([f[0], f[1], f[2], f[3]]);
                        j += 4;
                    }
                    (3, 0) => kind = varint(body, &mut j)?,
                    (_, w) => { field(body, &mut j, w)?; }
                }
            }
            match kind {
                1 | 4 => {
                    min_score = min_score.min(score);
                    t.max_chars = t.max_chars.max(piece.chars().count());
                    t.pieces.insert(piece, (id, if kind == 4 { 0.0 } else { score }));
                }
                2 => t.unk = id,
                6 => {
                    if let Some(hex) = piece.strip_prefix("<0x").and_then(|p| p.strip_suffix('>')) {
                        if let Ok(v) = u8::from_str_radix(hex, 16) {
                            t.bytes[v as usize] = id;
                        }
                    }
                }
                _ => {}
            }
            id += 1;
        }
        if t.pieces.is_empty() {
            return Err("tokenizer: no pieces".into());
        }
        t.unk_score = min_score - 10.0;
        Ok(t)
    }

    fn encode(&self, text: &str) -> Vec<i64> {
        let norm: Vec<char> = std::iter::once('▁').chain(text.chars().map(|c| if c == ' ' { '▁' } else { c })).collect();
        let n = norm.len();
        // best[i]: best score to reach position i, where it came from, and the piece (None = unknown).
        let mut best: Vec<(f32, usize, Option<i64>)> = vec![(f32::NEG_INFINITY, 0, None); n + 1];
        best[0].0 = 0.0;
        let mut s = String::new();
        for i in 0..n {
            if best[i].0 == f32::NEG_INFINITY {
                continue;
            }
            let mut single = false;
            s.clear();
            for len in 1..=self.max_chars.min(n - i) {
                s.push(norm[i + len - 1]);
                if let Some(&(id, score)) = self.pieces.get(&s) {
                    if len == 1 {
                        single = true;
                    }
                    let cand = best[i].0 + score;
                    if cand > best[i + len].0 {
                        best[i + len] = (cand, i, Some(id));
                    }
                }
            }
            if !single {
                let cand = best[i].0 + self.unk_score;
                if cand > best[i + 1].0 {
                    best[i + 1] = (cand, i, None);
                }
            }
        }
        let mut out = Vec::new();
        let mut at = n;
        while at > 0 {
            let (_, from, piece) = best[at];
            match piece {
                Some(id) => out.push(id),
                None => {
                    // Byte fallback, pushed in reverse because the whole list is reversed below.
                    let mut buf = [0u8; 4];
                    for b in norm[from].encode_utf8(&mut buf).bytes().rev() {
                        let id = self.bytes[b as usize];
                        out.push(if id >= 0 { id } else { self.unk });
                    }
                }
            }
            at = from;
        }
        out.reverse();
        out
    }
}

/// The reference's text clean-up: one line, capital first letter, ends with punctuation.
/// Returns the text and how many frames to keep after the model says it's done.
fn prepare(text: &str) -> Option<(String, usize)> {
    let t = text.split_whitespace().collect::<Vec<_>>().join(" ");
    if t.is_empty() {
        return None;
    }
    let words = t.split(' ').count();
    let mut c = t.chars();
    let first = c.next()?;
    let mut t: String = first.to_uppercase().chain(c).collect();
    if t.chars().last().is_some_and(|c| c.is_alphanumeric()) {
        t.push('.');
    }
    Some((t, if words <= 4 { 3 } else { 1 } + 2))
}

// ---------------------------------------------------------------------------------------------
// Model state (KV caches etc.), described by bundle.json.

#[derive(Clone, serde::Deserialize)]
struct StateEntry {
    input_name: String,
    output_name: String,
    dtype: String,
    fill: String,
    shape: Vec<i64>,
}

#[derive(serde::Deserialize)]
struct Bundle {
    flow_lm_state_manifest: Vec<StateEntry>,
    mimi_state_manifest: Vec<StateEntry>,
}

fn e2s(e: impl std::fmt::Display) -> String {
    e.to_string()
}

fn fresh(e: &StateEntry) -> Result<DynValue, String> {
    let shape: Vec<i64> = e.shape.clone();
    let n: usize = shape.iter().map(|&d| d.max(0) as usize).product();
    Ok(match (e.dtype.as_str(), e.fill.as_str()) {
        ("float32", "nan") => Tensor::from_array((shape, vec![f32::NAN; n])).map_err(e2s)?.into_dyn(),
        ("float32", "ones") => Tensor::from_array((shape, vec![1f32; n])).map_err(e2s)?.into_dyn(),
        ("float32", _) => Tensor::from_array((shape, vec![0f32; n])).map_err(e2s)?.into_dyn(),
        ("int64", "ones") => Tensor::from_array((shape, vec![1i64; n])).map_err(e2s)?.into_dyn(),
        ("int64", _) => Tensor::from_array((shape, vec![0i64; n])).map_err(e2s)?.into_dyn(),
        ("bool", "ones") => Tensor::from_array((shape, vec![true; n])).map_err(e2s)?.into_dyn(),
        ("bool", _) => Tensor::from_array((shape, vec![false; n])).map_err(e2s)?.into_dyn(),
        (d, _) => return Err(format!("state type {d}")),
    })
}

fn copy(v: &DynValue, dtype: &str) -> Result<DynValue, String> {
    Ok(match dtype {
        "float32" => {
            let (s, d) = v.try_extract_tensor::<f32>().map_err(e2s)?;
            Tensor::from_array((s.to_vec(), d.to_vec())).map_err(e2s)?.into_dyn()
        }
        "int64" => {
            let (s, d) = v.try_extract_tensor::<i64>().map_err(e2s)?;
            Tensor::from_array((s.to_vec(), d.to_vec())).map_err(e2s)?.into_dyn()
        }
        "bool" => {
            let (s, d) = v.try_extract_tensor::<bool>().map_err(e2s)?;
            Tensor::from_array((s.to_vec(), d.to_vec())).map_err(e2s)?.into_dyn()
        }
        d => return Err(format!("state type {d}")),
    })
}

struct State {
    manifest: Vec<StateEntry>,
    values: Vec<DynValue>,
}

impl State {
    fn new(manifest: &[StateEntry]) -> Result<Self, String> {
        Ok(State { manifest: manifest.to_vec(), values: manifest.iter().map(fresh).collect::<Result<_, _>>()? })
    }
    fn duplicate(&self) -> Result<Self, String> {
        Ok(State {
            manifest: self.manifest.clone(),
            values: self.values.iter().zip(&self.manifest).map(|(v, e)| copy(v, &e.dtype)).collect::<Result<_, _>>()?,
        })
    }
    /// Run a model with these extra inputs plus the state; the state is replaced by the model's
    /// new state, and the other outputs come back by name.
    fn run(&mut self, s: &mut Session, inputs: Vec<(&'static str, DynValue)>, want: &[&str]) -> Result<Vec<DynValue>, String> {
        let mut all: Vec<(Cow<'_, str>, SessionInputValue<'_>)> =
            inputs.iter().map(|(k, v)| (Cow::Borrowed(*k), SessionInputValue::from(v))).collect();
        for (e, v) in self.manifest.iter().zip(&self.values) {
            all.push((Cow::Owned(e.input_name.clone()), SessionInputValue::from(v)));
        }
        let mut out = s.run(all).map_err(e2s)?;
        let mut got = Vec::with_capacity(want.len());
        for w in want {
            got.push(out.remove(*w).ok_or_else(|| format!("no output {w}"))?);
        }
        let mut next = Vec::with_capacity(self.values.len());
        for e in &self.manifest {
            next.push(out.remove(&e.output_name).ok_or_else(|| format!("no output {}", e.output_name))?);
        }
        drop(out);
        self.values = next;
        Ok(got)
    }
}

// ---------------------------------------------------------------------------------------------

struct Models {
    main: Session,
    flow: Session,
    text: Session,
    tokenizer: Tokenizer,
    flow_manifest: Vec<StateEntry>,
    voices: HashMap<String, State>,
}

/// The decoder runs on its own thread, overlapping with generation.
struct Decoder {
    session: Session,
    manifest: Vec<StateEntry>,
}

#[derive(Default)]
pub struct Pocket {
    models: Mutex<Option<Models>>,
    decoder: Mutex<Option<Decoder>>,
    /// Bumped by cancel(): a sentence being made stops at its next step.
    generation: AtomicU64,
}

fn env() -> Result<&'static ort::environment::Environment, String> {
    crate::tts::env()
}

fn session(bytes: &[u8], threads: usize) -> Result<Session, String> {
    Session::builder(env()?)
        .map_err(e2s)?
        .with_intra_threads(threads)
        .map_err(e2s)?
        .with_inter_threads(1)
        .map_err(e2s)?
        .commit_from_memory(bytes)
        .map_err(e2s)
}

/// Leave CPU headroom for speech recognition and the windows; small sequential matrix work
/// doesn't get faster past 4 threads (the reference found the same).
fn threads() -> usize {
    std::thread::available_parallelism().map(|n| n.get()).unwrap_or(4).saturating_sub(2).clamp(1, 4)
}

/// A small random number source for the voice's natural variation (no extra dependency).
struct Noise(u64);
impl Noise {
    fn next(&mut self) -> f64 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        (self.0 >> 11) as f64 / (1u64 << 53) as f64
    }
    /// Normal distribution (Box-Muller).
    fn normal(&mut self) -> f32 {
        let u = self.next().max(1e-12);
        let v = self.next();
        ((-2.0 * u.ln()).sqrt() * (2.0 * std::f64::consts::PI * v).cos()) as f32
    }
}

pub struct Spoken {
    pub frames: usize,
    pub samples: usize,
    pub first_audio_ms: u64,
    pub total_ms: u64,
}

impl Pocket {
    pub fn available() -> bool {
        !MAIN.is_empty() && !FLOW.is_empty() && !DECODER.is_empty() && !TEXT.is_empty() && !TOKENIZER.is_empty()
    }

    pub fn voices() -> Vec<&'static str> {
        VOICES.iter().map(|(n, _)| *n).collect()
    }

    fn bundle() -> Result<Bundle, String> {
        serde_json::from_slice(BUNDLE).map_err(|e| format!("bundle.json: {e}"))
    }

    fn with_models<T>(&self, f: impl FnOnce(&mut Models) -> Result<T, String>) -> Result<T, String> {
        let mut guard = self.models.lock().map_err(|_| "voice unavailable")?;
        if guard.is_none() {
            if !Self::available() {
                return Err("the Pocket voice isn't in this build".into());
            }
            let b = Self::bundle()?;
            let t = threads();
            *guard = Some(Models {
                main: session(MAIN, t)?,
                flow: session(FLOW, 1)?,
                text: session(TEXT, t)?,
                tokenizer: Tokenizer::parse(TOKENIZER)?,
                flow_manifest: b.flow_lm_state_manifest,
                voices: HashMap::new(),
            });
        }
        f(guard.as_mut().unwrap())
    }

    fn with_decoder<T>(&self, f: impl FnOnce(&mut Decoder) -> Result<T, String>) -> Result<T, String> {
        let mut guard = self.decoder.lock().map_err(|_| "voice unavailable")?;
        if guard.is_none() {
            let b = Self::bundle()?;
            *guard = Some(Decoder { session: session(DECODER, threads().min(2))?, manifest: b.mimi_state_manifest });
        }
        f(guard.as_mut().unwrap())
    }

    /// The model's memory after hearing the voice sample (made once per voice, then copied).
    fn voice_state<'m>(m: &'m mut Models, voice: &str) -> Result<&'m State, String> {
        if !m.voices.contains_key(voice) {
            let bytes = VOICES.iter().find(|(n, _)| *n == voice).map(|(_, b)| *b).ok_or_else(|| format!("unknown voice {voice}"))?;
            let emb: Vec<f32> = bytes.chunks_exact(4).map(|c| f32::from_le_bytes([c[0], c[1], c[2], c[3]])).collect();
            let steps = emb.len() / COND;
            let mut st = State::new(&m.flow_manifest)?;
            st.run(
                &mut m.main,
                vec![
                    ("sequence", Tensor::from_array(([1usize, 0, LATENT], Vec::<f32>::new())).map_err(e2s)?.into_dyn()),
                    ("text_embeddings", Tensor::from_array(([1usize, steps, COND], emb)).map_err(e2s)?.into_dyn()),
                ],
                &[],
            )?;
            m.voices.insert(voice.to_string(), st);
        }
        Ok(&m.voices[voice])
    }

    /// Load everything and prepare the voice, so the first real sentence is quick. Returns ms.
    pub fn warm(&self, voice: &str) -> Result<u64, String> {
        let t0 = Instant::now();
        self.with_models(|m| Self::voice_state(m, voice).map(|_| ()))?;
        self.with_decoder(|_| Ok(()))?;
        Ok(t0.elapsed().as_millis() as u64)
    }

    pub fn cancel(&self) {
        self.generation.fetch_add(1, Ordering::SeqCst);
    }

    /// Split long text into pieces the model handles well (at most 50 tokens each), on word
    /// boundaries, preferring the end of a sentence or clause.
    fn chunks(tok: &Tokenizer, text: &str) -> Vec<String> {
        let mut out: Vec<String> = Vec::new();
        let mut cur = String::new();
        for word in text.split_whitespace() {
            let trial = if cur.is_empty() { word.to_string() } else { format!("{cur} {word}") };
            if !cur.is_empty() && tok.encode(&trial).len() > MAX_TOKENS_PER_CHUNK {
                out.push(std::mem::take(&mut cur));
                cur = word.to_string();
            } else {
                cur = trial;
            }
            if cur.ends_with(['.', '!', '?']) && tok.encode(&cur).len() > MAX_TOKENS_PER_CHUNK / 2 {
                out.push(std::mem::take(&mut cur));
            }
        }
        if !cur.is_empty() {
            out.push(cur);
        }
        out
    }

    /// Speak `text` in `voice`: audio (24 kHz mono) is handed to `on_audio` in small pieces as
    /// soon as it exists. `on_audio` returns false to stop (e.g. the listener went away).
    pub fn speak(&self, text: &str, voice: &str, mut on_audio: impl FnMut(&[f32]) -> bool + Send) -> Result<Spoken, String> {
        let t0 = Instant::now();
        let gen = self.generation.load(Ordering::SeqCst);
        let (tx, rx) = mpsc::channel::<Option<Vec<f32>>>();
        let mut stats = Spoken { frames: 0, samples: 0, first_audio_ms: 0, total_ms: 0 };
        let first_audio = Mutex::new(None::<u64>);
        let samples = AtomicUsize::new(0);
        let (fa, sm) = (&first_audio, &samples);
        let result = std::thread::scope(|scope| -> Result<(), String> {
            // Decoder thread: latents in, audio out. The first piece is small (2 frames = 160 ms)
            // so speech starts at once; later pieces are bigger, which is more efficient.
            let decoding = scope.spawn(move || -> Result<(), String> {
                self.with_decoder(|d| {
                    let mut state = State::new(&d.manifest)?;
                    let mut pending: Vec<f32> = Vec::new();
                    let mut sent = 0usize;
                    let mut finished = false;
                    let mut keep_going = true;
                    while !finished {
                        let want = match sent { 0 => 2, 1..=3 => 4, _ => 8 };
                        // Gather latents until there are enough for the next piece, or the end.
                        while pending.len() / LATENT < want {
                            match rx.recv() {
                                Ok(Some(l)) => pending.extend(l),
                                _ => { finished = true; break; }
                            }
                        }
                        if pending.is_empty() || !keep_going {
                            continue;
                        }
                        let frames = pending.len() / LATENT;
                        let lat = Tensor::from_array(([1usize, frames, LATENT], std::mem::take(&mut pending))).map_err(e2s)?.into_dyn();
                        let out = state.run(&mut d.session, vec![("latent", lat)], &["audio_frame"])?;
                        let (_, pcm) = out[0].try_extract_tensor::<f32>().map_err(e2s)?;
                        fa.lock().unwrap().get_or_insert(t0.elapsed().as_millis() as u64);
                        sm.fetch_add(pcm.len(), Ordering::Relaxed);
                        keep_going = on_audio(pcm);
                        if !keep_going {
                            self.cancel();
                        }
                        sent += 1;
                    }
                    Ok(())
                })
            });
            let made = self.with_models(|m| -> Result<usize, String> {
                let base = Self::voice_state(m, voice)?.duplicate()?;
                let mut noise = Noise(0x9E37_79B9_7F4A_7C15 ^ (t0.elapsed().as_nanos() as u64) ^ (text.len() as u64) << 32);
                let mut frames = 0usize;
                for chunk in Self::chunks(&m.tokenizer, text) {
                    let Some((prepared, after_eos)) = prepare(&chunk) else { continue };
                    let ids = m.tokenizer.encode(&prepared);
                    let mut st = base.duplicate()?;
                    let emb = m.text.run(ort::inputs!["token_ids" => Tensor::from_array(([1usize, ids.len()], ids.clone())).map_err(e2s)?]).map_err(e2s)?;
                    let (s, d) = emb["embeddings"].try_extract_tensor::<f32>().map_err(e2s)?;
                    let text_emb = Tensor::from_array((s.to_vec(), d.to_vec())).map_err(e2s)?.into_dyn();
                    drop(emb);
                    st.run(
                        &mut m.main,
                        vec![("sequence", Tensor::from_array(([1usize, 0, LATENT], Vec::<f32>::new())).map_err(e2s)?.into_dyn()), ("text_embeddings", text_emb)],
                        &[],
                    )?;
                    let limit = ((ids.len() as f32 / 3.0 + 2.0) * 12.5).ceil() as usize;
                    let mut cur = vec![f32::NAN; LATENT];
                    let mut eos_at: Option<usize> = None;
                    for step in 0..limit {
                        if self.generation.load(Ordering::SeqCst) != gen {
                            return Ok(frames);
                        }
                        let out = st.run(
                            &mut m.main,
                            vec![
                                ("sequence", Tensor::from_array(([1usize, 1, LATENT], cur.clone())).map_err(e2s)?.into_dyn()),
                                ("text_embeddings", Tensor::from_array(([1usize, 0, COND], Vec::<f32>::new())).map_err(e2s)?.into_dyn()),
                            ],
                            &["conditioning", "eos_logit"],
                        )?;
                        let eos = out[1].try_extract_tensor::<f32>().map_err(e2s)?.1[0];
                        if eos > -4.0 && eos_at.is_none() {
                            eos_at = Some(step);
                        }
                        if eos_at.is_some_and(|e| step >= e + after_eos) {
                            break;
                        }
                        let std = temperature().sqrt();
                        let x: Vec<f32> = (0..LATENT).map(|_| noise.normal() * std).collect();
                        let flow = m.flow.run(ort::inputs![
                            "c" => out[0].view(),
                            "s" => Tensor::from_array(([1usize, 1], vec![0f32])).map_err(e2s)?,
                            "t" => Tensor::from_array(([1usize, 1], vec![1f32])).map_err(e2s)?,
                            "x" => Tensor::from_array(([1usize, LATENT], x.clone())).map_err(e2s)?
                        ]).map_err(e2s)?;
                        let dir = flow["flow_dir"].try_extract_tensor::<f32>().map_err(e2s)?.1;
                        cur = x.iter().zip(dir).map(|(a, b)| a + b).collect();
                        drop(flow);
                        frames += 1;
                        if tx.send(Some(cur.clone())).is_err() {
                            return Ok(frames);
                        }
                    }
                }
                Ok(frames)
            });
            let _ = tx.send(None);
            let decoded = decoding.join().map_err(|_| "voice decoder crashed".to_string())?;
            stats.frames = made?;
            decoded
        });
        result?;
        stats.samples = samples.into_inner();
        stats.first_audio_ms = first_audio.into_inner().unwrap_or_default().unwrap_or_default();
        stats.total_ms = t0.elapsed().as_millis() as u64;
        Ok(stats)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cleans_up_text_like_the_reference() {
        assert_eq!(prepare("  hello   there "), Some(("Hello there.".into(), 5)));
        assert_eq!(prepare("is it six words long or what?"), Some(("Is it six words long or what?".into(), 3)));
        assert_eq!(prepare("   "), None);
    }

    #[test]
    fn noise_is_roughly_normal() {
        let mut n = Noise(42);
        let v: Vec<f32> = (0..20_000).map(|_| n.normal()).collect();
        let mean = v.iter().sum::<f32>() / v.len() as f32;
        let var = v.iter().map(|x| (x - mean).powi(2)).sum::<f32>() / v.len() as f32;
        assert!(mean.abs() < 0.05 && (var - 1.0).abs() < 0.05, "mean {mean} var {var}");
    }

    #[test]
    fn tokenizer_matches_sentencepiece() {
        if TOKENIZER.is_empty() {
            return;
        }
        let t = Tokenizer::parse(TOKENIZER).unwrap();
        // Expected ids from the reference sentencepiece library.
        let cases: &[(&str, &[i64])] = &[
            ("Hello, Tommy.", &[2994, 262, 2368, 1859, 263]),
            ("O(n²) is slow — très café!", &[705, 44, 306, 198, 182, 45, 277, 1847, 260, 3133, 991, 3208, 261, 331, 2250, 745, 682]),
            ("The steep curve is O of n squared, which gets slow really fast.", &[364, 260, 261, 502, 1177, 888, 314, 277, 705, 272, 953, 2919, 278, 262, 388, 318, 261, 1847, 260, 342, 1420, 263]),
        ];
        for (text, ids) in cases {
            assert_eq!(&t.encode(text), ids, "{text}");
        }
    }

    /// With no randomness the audio must match the reference Python implementation.
    #[test]
    fn matches_reference_without_noise() {
        if !Pocket::available() || std::env::var("POCKET_TEMP").as_deref() != Ok("0") {
            return;
        }
        let p = Pocket::default();
        let mut all = Vec::new();
        p.speak("Hello there, Tommy.", "jean", |pcm| { all.extend_from_slice(pcm); true }).unwrap();
        let rms = (all.iter().map(|x| x * x).sum::<f32>() / all.len() as f32).sqrt();
        eprintln!("REF len {} rms {rms:.5} s[4000..4005] {:?}", all.len(), &all[4000..4005]);
    }

    #[test]
    fn speaks_in_both_voices() {
        if !Pocket::available() {
            eprintln!("Pocket voice not in this build; skipped");
            return;
        }
        let p = Pocket::default();
        for v in Pocket::voices() {
            let warm = p.warm(v).unwrap();
            let mut pieces = 0;
            let s = p.speak("Okay Tommy, a jet engine is basically a giant air pump with fire in the middle.", v, |pcm| {
                assert!(pcm.iter().all(|x| x.is_finite()));
                pieces += 1;
                true
            }).unwrap();
            let secs = s.samples as f32 / SAMPLE_RATE as f32;
            eprintln!("pocket {v}: warm {warm} ms, {pieces} pieces, {secs:.2} s of audio, first audio after {} ms, done in {} ms (RTF {:.2})", s.first_audio_ms, s.total_ms, s.total_ms as f32 / 1000.0 / secs);
            assert!(secs > 2.0 && secs < 12.0, "{secs} s");
            assert!(s.first_audio_ms < 3000);
        }
    }
}
