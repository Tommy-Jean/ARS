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
    Stop,
    Error(String),
    Other,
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
    fn understands_anthropic_events_too() {
        let ev = |event: &str, data: &str| SseEvent { event: event.into(), data: data.into() };
        assert_eq!(interpret(&ev("content_block_delta", r#"{"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"SAY hi"}}"#)), Delta::Text("SAY hi".into()));
        assert_eq!(interpret(&ev("content_block_delta", r#"{"type":"content_block_delta","delta":{"type":"thinking_delta","thinking":"hm"}}"#)), Delta::Thinking);
        assert_eq!(interpret(&ev("message_stop", r#"{"type":"message_stop"}"#)), Delta::Stop);
        let err = interpret(&ev("error", r#"{"type":"error","error":{"type":"api_error","message":"sk-ant-SECRET"}}"#));
        assert!(matches!(err, Delta::Error(ref m) if !m.contains("SECRET")));
    }
}
