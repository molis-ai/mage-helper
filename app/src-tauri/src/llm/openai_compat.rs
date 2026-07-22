use crate::llm::provider::{CanonicalRequest, TokenChunk};
use eventsource_stream::Eventsource;
use futures_util::StreamExt;
use tauri::ipc::Channel;

/// 非流式：一次返回完整内容。用于生成会前准备卡片等结构化输出。
pub async fn chat(http: &reqwest::Client, req: CanonicalRequest) -> Result<String, String> {
    let body = build_body(&req, false);
    let resp = http
        .post(format!("{}/chat/completions", req.base_url))
        .bearer_auth(&req.api_key)
        .json(&body)
        .send()
        .await
        .map_err(|e| format!("请求失败: {e}"))?;
    if !resp.status().is_success() {
        let status = resp.status();
        let text = resp.text().await.unwrap_or_default();
        return Err(format!("LLM 返回 {status}: {text}"));
    }
    let v: serde_json::Value = resp.json().await.map_err(|e| format!("解析失败: {e}"))?;
    let content = v["choices"][0]["message"]["content"]
        .as_str()
        .unwrap_or("")
        .to_string();
    Ok(content)
}

/// 流式：逐 token 经 Channel 推送。
pub async fn chat_stream(
    http: &reqwest::Client,
    req: CanonicalRequest,
    on_token: Channel<TokenChunk>,
) -> Result<(), String> {
    let body = build_body(&req, true);
    let resp = http
        .post(format!("{}/chat/completions", req.base_url))
        .bearer_auth(&req.api_key)
        .json(&body)
        .send()
        .await
        .map_err(|e| format!("请求失败: {e}"))?;
    if !resp.status().is_success() {
        let status = resp.status();
        let text = resp.text().await.unwrap_or_default();
        return Err(format!("LLM 返回 {status}: {text}"));
    }
    let mut sse = resp.bytes_stream().eventsource();
    while let Some(item) = sse.next().await {
        let ev = item.map_err(|e| format!("SSE 错误: {e}"))?;
        if ev.data == "[DONE]" {
            break;
        }
        let v: serde_json::Value = match serde_json::from_str(&ev.data) {
            Ok(v) => v,
            Err(_) => continue,
        };
        if let Some(delta) = v["choices"][0]["delta"]["content"].as_str() {
            if !delta.is_empty() {
                on_token
                    .send(TokenChunk {
                        content: delta.to_string(),
                    })
                    .map_err(|e| format!("Channel 发送失败: {e}"))?;
            }
        }
    }
    Ok(())
}

fn build_body(req: &CanonicalRequest, stream: bool) -> serde_json::Value {
    let mut messages: Vec<serde_json::Value> = Vec::new();
    if let Some(sys) = &req.system_prompt {
        messages.push(serde_json::json!({ "role": "system", "content": sys }));
    }
    for m in &req.messages {
        messages.push(serde_json::json!({ "role": m.role, "content": m.content }));
    }
    serde_json::json!({
        "model": req.model,
        "stream": stream,
        "messages": messages,
        "temperature": req.temperature.unwrap_or(0.7),
    })
}
