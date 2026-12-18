//! The only place ARS talks to the network. The URL is a constant: nothing the
//! webview sends can change where the request goes or which key is used.

use std::time::Duration;

pub const API_URL: &str = "https://api.anthropic.com/v1/messages";

/// Build a readable error from a non-2xx response, preferring the API's own message.
pub fn format_api_error(status: u16, body: &str) -> String {
    let detail = serde_json::from_str::<serde_json::Value>(body)
        .ok()
        .and_then(|v| v["error"]["message"].as_str().map(str::to_owned))
        .unwrap_or_default();
    if detail.is_empty() {
        format!("Claude API error {status}")
    } else {
        format!("Claude API error {status}: {detail}")
    }
}

use crate::sse::{interpret, Delta, SseParser};
use std::sync::OnceLock;

/// One client for the app's lifetime: keeps the TLS connection to the API warm,
/// which saves a few hundred milliseconds on every question after the first.
fn client() -> Result<&'static reqwest::Client, String> {
    static CLIENT: OnceLock<reqwest::Client> = OnceLock::new();
    if let Some(c) = CLIENT.get() {
        return Ok(c);
    }
    let c = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(10))
        .read_timeout(Duration::from_secs(90))
        .pool_idle_timeout(Duration::from_secs(300))
        .tcp_keepalive(Duration::from_secs(30))
        .build()
        .map_err(|e| format!("Couldn't start a network client: {}", e.without_url()))?;
    Ok(CLIENT.get_or_init(|| c))
}

/// Stream a Messages API request with `key`, calling `on` for each piece of the answer
/// as it arrives. Stops early (Ok) as soon as `cancelled()` is true.
pub async fn stream(
    key: &str,
    body: &serde_json::Value,
    cancelled: impl Fn() -> bool,
    mut on: impl FnMut(Delta),
) -> Result<(), String> {
    let mut key_header = reqwest::header::HeaderValue::from_str(key)
        .map_err(|_| "The saved API key can't be used in a request. Save it again in Settings.".to_string())?;
    key_header.set_sensitive(true);

    let mut body = body.clone();
    body["stream"] = serde_json::Value::Bool(true);

    let mut res = client()?
        .post(API_URL)
        .header("x-api-key", key_header)
        .header("anthropic-version", "2023-06-01")
        .json(&body)
        .send()
        .await
        .map_err(|e| format!("Couldn't reach the Claude API: {}", e.without_url()))?;

    let status = res.status();
    if !status.is_success() {
        let text = res.text().await.unwrap_or_default();
        return Err(format_api_error(status.as_u16(), &text));
    }

    let mut parser = SseParser::default();
    loop {
        if cancelled() {
            return Ok(());
        }
        let chunk = res
            .chunk()
            .await
            .map_err(|e| format!("The answer was cut off: {}", e.without_url()))?;
        let Some(chunk) = chunk else { return Ok(()) };
        for ev in parser.push(&chunk) {
            match interpret(&ev) {
                Delta::Error(m) => return Err(format!("Claude API error: {m}")),
                Delta::Stop => {
                    on(Delta::Stop);
                    return Ok(());
                }
                Delta::Other => {}
                d => on(d),
            }
        }
    }
}

/// Open the TLS connection ahead of the first question with a bare HEAD request
/// (no key, no body), so the first real question does not pay for the handshake.
pub async fn warm_up() {
    if let Ok(c) = client() {
        let _ = c.head(API_URL).send().await;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn uses_the_anthropic_messages_endpoint_only() {
        assert_eq!(API_URL, "https://api.anthropic.com/v1/messages");
    }

    #[test]
    fn error_uses_api_message_when_present() {
        let body = r#"{"type":"error","error":{"type":"authentication_error","message":"invalid x-api-key"}}"#;
        assert_eq!(format_api_error(401, body), "Claude API error 401: invalid x-api-key");
    }

    #[test]
    fn error_falls_back_for_non_json_or_missing_message() {
        assert_eq!(format_api_error(502, "<html>Bad gateway</html>"), "Claude API error 502");
        assert_eq!(format_api_error(500, "{}"), "Claude API error 500");
        assert_eq!(format_api_error(429, r#"{"error":{"message":""}}"#), "Claude API error 429");
    }
}
