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

/// POST `body` to the Messages API with `key`. Returns the raw response text on success.
pub async fn call(key: &str, body: &serde_json::Value) -> Result<String, String> {
    let mut key_header = reqwest::header::HeaderValue::from_str(key)
        .map_err(|_| "The saved API key can't be used in a request. Save it again in Settings.".to_string())?;
    key_header.set_sensitive(true);

    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(180))
        .build()
        .map_err(|e| format!("Couldn't start a network client: {}", e.without_url()))?;

    let res = client
        .post(API_URL)
        .header("x-api-key", key_header)
        .header("anthropic-version", "2023-06-01")
        .json(body)
        .send()
        .await
        .map_err(|e| format!("Couldn't reach the Claude API: {}", e.without_url()))?;

    let status = res.status();
    let text = res
        .text()
        .await
        .map_err(|e| format!("Couldn't read the Claude API response: {}", e.without_url()))?;
    if !status.is_success() {
        return Err(format_api_error(status.as_u16(), &text));
    }
    Ok(text)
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
