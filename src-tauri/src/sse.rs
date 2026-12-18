//! Server-sent events from the Messages API, parsed incrementally.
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
        "content_block_delta" => match v["delta"]["type"].as_str() {
            Some("text_delta") => Delta::Text(v["delta"]["text"].as_str().unwrap_or("").to_string()),
            Some("thinking_delta") | Some("signature_delta") => Delta::Thinking,
            _ => Delta::Other,
        },
        "content_block_start" if v["content_block"]["type"] == "thinking" => Delta::Thinking,
        "message_stop" => Delta::Stop,
        "error" => Delta::Error(
            v["error"]["message"].as_str().unwrap_or("The Claude API stream failed.").to_string(),
        ),
        _ => Delta::Other,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn text_ev(t: &str) -> String {
        format!(
            "event: content_block_delta\ndata: {{\"type\":\"content_block_delta\",\"index\":0,\"delta\":{{\"type\":\"text_delta\",\"text\":{}}}}}\n\n",
            serde_json::to_string(t).unwrap()
        )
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
        let raw = "event: message_stop\r\ndata: {\"type\":\"message_stop\"}\r\n\r\n";
        let got = SseParser::default().push(raw.as_bytes());
        assert_eq!(interpret(&got[0]), Delta::Stop);
    }

    #[test]
    fn recognises_thinking_errors_and_noise() {
        let think = SseEvent { event: "content_block_delta".into(), data: r#"{"type":"content_block_delta","delta":{"type":"thinking_delta","thinking":"hm"}}"#.into() };
        assert_eq!(interpret(&think), Delta::Thinking);
        let err = SseEvent { event: "error".into(), data: r#"{"type":"error","error":{"type":"overloaded_error","message":"Overloaded"}}"#.into() };
        assert_eq!(interpret(&err), Delta::Error("Overloaded".into()));
        let ping = SseEvent { event: "ping".into(), data: r#"{"type":"ping"}"#.into() };
        assert_eq!(interpret(&ping), Delta::Other);
        let junk = SseEvent { event: "x".into(), data: "not json".into() };
        assert_eq!(interpret(&junk), Delta::Other);
    }
}
