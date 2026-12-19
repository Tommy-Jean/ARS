//! Server-sent events from the Anthropic Messages and OpenAI Responses APIs, parsed incrementally.
//! The two families use different event names, so one interpreter handles both.
//! Pure code: no network, so it is unit-tested on any OS.

#[derive(Debug, Clone, PartialEq)]
pub struct SseEvent {
    pub event: String,
    pub data: String,
}

/// Accepts raw bytes as they arrive (chunks may split lines or UTF-8 characters)
/// and returns every event that is complete.
#[derive(Default)]
pub struct SseParser {
    buf: Vec<u8>,
}

impl SseParser {
    pub fn push(&mut self, chunk: &[u8]) -> Vec<SseEvent> {
        self.buf.extend(chunk.iter().copied().filter(|&b| b != b'\r'));
        let mut out = Vec::new();
        while let Some(end) = self.buf.windows(2).position(|w| w == b"\n\n") {
            let raw: Vec<u8> = self.buf.drain(..end + 2).collect();
            let text = String::from_utf8_lossy(&raw[..end]);
            let mut event = String::new();
            let mut data: Vec<&str> = Vec::new();
            for line in text.lines() {
                if let Some(v) = line.strip_prefix("event:") {
                    event = v.trim().to_string();
                } else if let Some(v) = line.strip_prefix("data:") {
                    data.push(v.strip_prefix(' ').unwrap_or(v));
                }
            }
            if !event.is_empty() || !data.is_empty() {
                out.push(SseEvent { event, data: data.join("\n") });
            }
        }
        out
    }
}

#[derive(Debug, Clone, PartialEq)]
pub enum Delta {
    Text(String),
    Thinking,
    Usage(Usage),
    Stop,
    Error(String),
    Other,
}

/// Token counts the API reports (for the daily cost in Settings). Counts only, never text.
#[derive(Debug, Clone, Default, PartialEq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Usage {
    pub input: Option<u64>,
    pub output: Option<u64>,
    pub cache_read: Option<u64>,
    pub cache_write: Option<u64>,
}

/// The token counts in an event, if it carries any. Anthropic: `message_start` (input, cache)
/// and `message_delta` (output so far). OpenAI: `response.completed` (all of them).
pub fn usage_of(ev: &SseEvent) -> Option<Usage> {
    let v = serde_json::from_str::<serde_json::Value>(&ev.data).ok()?;
    let n = |x: &serde_json::Value| x.as_u64();
    match v["type"].as_str().unwrap_or(ev.event.as_str()) {
        "message_start" => {
            let u = &v["message"]["usage"];
            Some(Usage { input: n(&u["input_tokens"]), output: n(&u["output_tokens"]), cache_read: n(&u["cache_read_input_tokens"]), cache_write: n(&u["cache_creation_input_tokens"]) })
        }
        "message_delta" => {
            let u = &v["usage"];
            u.is_object().then(|| Usage { output: n(&u["output_tokens"]), ..Default::default() })
        }
        "response.completed" => {
            let u = &v["response"]["usage"];
            u.is_object().then(|| {
                let cached = n(&u["input_tokens_details"]["cached_tokens"]);
                Usage { input: n(&u["input_tokens"]).map(|i| i.saturating_sub(cached.unwrap_or(0))), output: n(&u["output_tokens"]), cache_read: cached, cache_write: None }
            })
        }
        _ => None,
    }
}

/// What an event means for ARS: answer text, "still thinking", end, or an error.
pub fn interpret(ev: &SseEvent) -> Delta {
    let Ok(v) = serde_json::from_str::<serde_json::Value>(&ev.data) else {
        return Delta::Other;
    };
    match v["type"].as_str().unwrap_or(ev.event.as_str()) {
        // Anthropic Messages
        "content_block_delta" => match v["delta"]["type"].as_str() {
            Some("text_delta") => Delta::Text(v["delta"]["text"].as_str().unwrap_or("").to_string()),
            Some("thinking_delta") | Some("signature_delta") => Delta::Thinking,
            _ => Delta::Other,
        },
        "content_block_start" if v["content_block"]["type"] == "thinking" => Delta::Thinking,
        "message_stop" => Delta::Stop,
        // OpenAI Responses
        "response.output_text.delta" => Delta::Text(v["delta"].as_str().unwrap_or("").to_string()),
        "response.output_item.added" if v["item"]["type"] == "reasoning" => Delta::Thinking,
        "response.reasoning_summary_text.delta" => Delta::Thinking,
        // A text part ending is NOT completion of the response.
        "response.completed" => Delta::Stop,
        "response.incomplete" => {
            let reason = v["response"]["incomplete_details"]["reason"].as_str();
            Delta::Error(match reason {
                Some("max_output_tokens") => "The answer reached its output limit. Ask a follow-up to continue.",
                _ => "The answer was incomplete. Please try again.",
            }.into())
        }
        "response.refusal.delta" => Delta::Error("The model declined this request.".into()),
        // Both. Raw error text is never relayed (it can quote the key).
        "error" if v["error"]["type"] == "overloaded_error" => Delta::Error("The model is overloaded right now. Please retry.".into()),
        "response.failed" | "error" => Delta::Error("The response failed. Please try again.".into()),
        _ => Delta::Other,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn text_ev(t: &str) -> String {
        format!("event: response.output_text.delta\ndata: {{\"type\":\"response.output_text.delta\",\"delta\":{}}}\n\n",
            serde_json::to_string(t).unwrap())
    }

    #[test]
    fn parses_events_split_across_chunks() {
        let all = format!("{}{}", text_ev("SAY Hel"), text_ev("lo\n"));
        let bytes = all.as_bytes();
        let mut p = SseParser::default();
        let mut got = Vec::new();
        for chunk in bytes.chunks(7) {
            got.extend(p.push(chunk));
        }
        let texts: Vec<Delta> = got.iter().map(interpret).collect();
        assert_eq!(texts, vec![Delta::Text("SAY Hel".into()), Delta::Text("lo\n".into())]);
    }

    #[test]
    fn keeps_multibyte_characters_split_mid_byte() {
        let all = text_ev("café → ok");
        let bytes = all.as_bytes();
        let split = all.find('é').unwrap() + 1; // inside the 2-byte é
        let mut p = SseParser::default();
        let mut got = p.push(&bytes[..split]);
        got.extend(p.push(&bytes[split..]));
        assert_eq!(interpret(&got[0]), Delta::Text("café → ok".into()));
    }

    #[test]
    fn handles_crlf_line_endings() {
        let raw = "event: response.completed\r\ndata: {\"type\":\"response.completed\"}\r\n\r\n";
        let got = SseParser::default().push(raw.as_bytes());
        assert_eq!(interpret(&got[0]), Delta::Stop);
    }

    #[test]
    fn recognises_thinking_and_terminal_events_without_leaking_raw_error() {
        let ev = |event: &str, data: &str| SseEvent { event: event.into(), data: data.into() };
        assert_eq!(interpret(&ev("response.output_item.added", r#"{"type":"response.output_item.added","item":{"type":"reasoning"}}"#)), Delta::Thinking);
        assert_eq!(interpret(&ev("response.output_text.done", r#"{"type":"response.output_text.done"}"#)), Delta::Other);
        assert_eq!(interpret(&ev("response.completed", r#"{"type":"response.completed"}"#)), Delta::Stop);
        assert!(matches!(interpret(&ev("response.incomplete", r#"{"type":"response.incomplete","response":{"incomplete_details":{"reason":"max_output_tokens"}}}"#)), Delta::Error(_)));
        let err = interpret(&ev("error", r#"{"type":"error","message":"raw key sk-SECRET"}"#));
        assert!(matches!(err, Delta::Error(ref m) if !m.contains("SECRET")));
        assert_eq!(interpret(&ev("ping", r#"{"type":"ping"}"#)), Delta::Other);
        assert_eq!(interpret(&ev("x", "not json")), Delta::Other);
    }

    #[test]
    fn reads_token_counts_only() {
        let ev = |event: &str, data: &str| SseEvent { event: event.into(), data: data.into() };
        let start = usage_of(&ev("message_start", r#"{"type":"message_start","message":{"usage":{"input_tokens":120,"cache_read_input_tokens":3000,"cache_creation_input_tokens":0,"output_tokens":1}}}"#)).unwrap();
        assert_eq!(start, Usage { input: Some(120), output: Some(1), cache_read: Some(3000), cache_write: Some(0) });
        let delta = usage_of(&ev("message_delta", r#"{"type":"message_delta","usage":{"output_tokens":512}}"#)).unwrap();
        assert_eq!(delta.output, Some(512));
        let oa = usage_of(&ev("response.completed", r#"{"type":"response.completed","response":{"usage":{"input_tokens":1000,"output_tokens":50,"input_tokens_details":{"cached_tokens":800}}}}"#)).unwrap();
        assert_eq!(oa, Usage { input: Some(200), output: Some(50), cache_read: Some(800), cache_write: None });
        assert_eq!(usage_of(&ev("ping", r#"{"type":"ping"}"#)), None);
    }

    #[test]
    fn understands_anthropic_events_too() {
        let ev = |event: &str, data: &str| SseEvent { event: event.into(), data: data.into() };
        assert_eq!(interpret(&ev("content_block_delta", r#"{"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"SAY hi"}}"#)), Delta::Text("SAY hi".into()));
        assert_eq!(interpret(&ev("content_block_delta", r#"{"type":"content_block_delta","delta":{"type":"thinking_delta","thinking":"hm"}}"#)), Delta::Thinking);
        assert_eq!(interpret(&ev("message_stop", r#"{"type":"message_stop"}"#)), Delta::Stop);
        let err = interpret(&ev("error", r#"{"type":"error","error":{"type":"api_error","message":"sk-ant-SECRET"}}"#));
        assert!(matches!(err, Delta::Error(ref m) if !m.contains("SECRET")));
    }
}
