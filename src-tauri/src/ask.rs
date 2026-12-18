//! The only place ARS talks to the network. The URL is a constant: nothing the
//! webview sends can change where the request goes or which key is used.

use std::time::Duration;

pub const API_URL: &str = "https://api.openai.com/v1/responses";

/// Never relay raw API error text: auth errors can contain part of the key.
/// Give a useful status-specific message without exposing credentials or input.
pub fn format_api_error(status: u16, body: &str) -> String {
    let code = serde_json::from_str::<serde_json::Value>(body).ok()
        .and_then(|v| v["error"]["code"].as_str().map(str::to_owned));
    let detail = match (status, code.as_deref()) {
        (401, _) => "Invalid or expired OpenAI key. Check Settings.",
        (403, _) => "This project cannot access the selected model.",
        (_, Some("model_not_found")) => "The selected model isn't available to your OpenAI project. Check the model ID and access.",
        (_, Some("insufficient_quota")) => "Your OpenAI API project has insufficient quota. Check API billing.",
        (429, _) => "OpenAI rate limit reached. Try again shortly or check API billing.",
        (400, _) => "OpenAI rejected the request. Check the model in Settings.",
        (500..=599, _) => "OpenAI is temporarily unavailable. Please retry.",
        _ => "The request failed. Please retry.",
    };
    format!("OpenAI API error {status}: {detail}")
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
        .redirect(reqwest::redirect::Policy::none())
        .read_timeout(Duration::from_secs(90))
        .pool_idle_timeout(Duration::from_secs(300))
        .tcp_keepalive(Duration::from_secs(30))
        .build()
        .map_err(|e| format!("Couldn't start a network client: {}", e.without_url()))?;
    Ok(CLIENT.get_or_init(|| c))
}

fn request_body(body: &serde_json::Value) -> Result<serde_json::Value, String> {
    let model = body["model"].as_str().filter(|m| m.starts_with("gpt-") && m.len() <= 100
        && m.chars().all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '-')).ok_or("Select an OpenAI GPT model in Settings.")?;
    let input = body["input"].as_array().filter(|a| !a.is_empty() && a.len() <= 32).ok_or("Missing conversation input")?;
    for item in input {
        if !matches!(item["role"].as_str(), Some("developer" | "user" | "assistant")) {
            return Err("Invalid conversation role".into());
        }
        match &item["content"] {
            serde_json::Value::String(_) => {}
            serde_json::Value::Array(parts) if item["role"] == "user" => {
                for part in parts {
                    match part["type"].as_str() {
                        Some("input_text") if part["text"].is_string() => {}
                        Some("input_image") if part["image_url"].as_str().is_some_and(|u| u.starts_with("data:image/jpeg;base64,")) => {}
                        _ => return Err("Invalid screen input".into()),
                    }
                }
            }
            _ => return Err("Invalid conversation message".into()),
        }
    }
    let effort = match body["reasoning"]["effort"].as_str() {
        Some("medium") => "medium",
        _ => "low",
    };
    let max = body["max_output_tokens"].as_u64().unwrap_or(4000).clamp(1000, 16000);
    Ok(serde_json::json!({
        "model": model, "input": input, "reasoning": {"effort":effort},
        "max_output_tokens": max, "stream": true, "store": false, "service_tier":"default"
    }))
}

/// Stream a Responses API request with `key`, calling `on` for each piece of the answer
/// as it arrives. Stops early (Ok) as soon as `cancelled()` is true.
pub async fn stream(
    key: &str,
    body: &serde_json::Value,
    cancelled: impl Fn() -> bool,
    mut on: impl FnMut(Delta),
) -> Result<(), String> {
    let mut key_header = reqwest::header::HeaderValue::from_str(&format!("Bearer {key}"))
        .map_err(|_| "The saved API key can't be used in a request. Save it again in Settings.".to_string())?;
    key_header.set_sensitive(true);

    // Only send the narrow data-only request ARS supports. No tools, background
    // tasks, external assets, conversation IDs, premium service tier, or storage.
    let body = request_body(body)?;

    let mut res = client()?
        .post(API_URL)
        .header(reqwest::header::AUTHORIZATION, key_header)
        .header(reqwest::header::ACCEPT, "text/event-stream")
        .json(&body)
        .send()
        .await
        .map_err(|e| format!("Couldn't reach the OpenAI API: {}", e.without_url()))?;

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
        let Some(chunk) = chunk else {
            if cancelled() { return Ok(()); }
            return Err("The OpenAI stream ended before the answer completed.".into());
        };
        if cancelled() { return Ok(()); }
        for ev in parser.push(&chunk) {
            match interpret(&ev) {
                Delta::Error(m) => return Err(format!("OpenAI API: {m}")),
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
    use serde_json::json;

    #[test]
    fn uses_openai_responses_endpoint_only() {
        assert_eq!(API_URL, "https://api.openai.com/v1/responses");
    }
    #[test]
    fn errors_never_echo_remote_auth_messages() {
        let msg = format_api_error(401, r#"{"error":{"message":"Incorrect key sk-SECRET"}}"#);
        assert!(msg.contains("Invalid or expired"));
        assert!(!msg.contains("SECRET"));
        assert!(format_api_error(429, r#"{"error":{"code":"insufficient_quota"}}"#).contains("billing"));
    }
    #[test]
    fn strips_tools_and_premium_tier_and_forces_no_storage() {
        let r = request_body(&json!({
            "model":"gpt-6.2-sol","input":[{"role":"user","content":"hello"}],
            "tools":[{"type":"web_search"}],"store":true,"service_tier":"priority",
            "max_output_tokens":100000,"reasoning":{"effort":"high"}
        })).unwrap();
        assert_eq!(r["store"],false);
        assert_eq!(r["stream"],true);
        assert_eq!(r["service_tier"],"default");
        assert_eq!(r["reasoning"]["effort"],"low");
        assert_eq!(r["max_output_tokens"],16000);
        assert!(r.get("tools").is_none());
    }
    #[test]
    fn rejects_old_model_and_external_image_urls() {
        assert!(request_body(&json!({"model":"claude-haiku-5-5","input":[{"role":"user","content":"hello"}]})).is_err());
        assert!(request_body(&json!({"model":"gpt-6.2-sol","input":[{"role":"user","content":[{"type":"input_image","image_url":"https://example.org/image.jpg"}]}]})).is_err());
    }
}
