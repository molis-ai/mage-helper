use crate::llm::provider::{CanonicalRequest, ChatResponse, ToolCall};
use eventsource_stream::Eventsource;
use futures_util::StreamExt;
use serde_json::Value;

/// 非流式：一次返回完整内容 + 可选 tool_calls。
pub async fn chat(http: &reqwest::Client, req: CanonicalRequest) -> Result<String, String> {
    let resp = chat_raw(http, req).await?;
    Ok(resp.content)
}

pub async fn chat_raw(http: &reqwest::Client, req: CanonicalRequest) -> Result<ChatResponse, String> {
    let body = build_body(&req, false);
    let url = chat_url(&req.base_url);
    let resp = http
        .post(&url)
        .bearer_auth(&req.api_key)
        .json(&body)
        .send()
        .await
        .map_err(|e| format!("请求失败: {e}"))?;
    if !resp.status().is_success() {
        let status = resp.status();
        let text = resp.text().await.unwrap_or_default();
        return Err(format_llm_http_error(status.as_u16(), &text, &req.base_url));
    }
    let v: Value = resp.json().await.map_err(|e| format!("解析失败: {e}"))?;
    if let Some(code) = v.pointer("/base_resp/status_code").and_then(|x| x.as_i64()) {
        if code != 0 {
            let msg = v
                .pointer("/base_resp/status_msg")
                .and_then(|x| x.as_str())
                .unwrap_or("unknown");
            return Err(format!("LLM base_resp {code}: {msg}"));
        }
    }
    Ok(parse_chat_response(&v))
}

/// 流式：token 经闭包推送（服务层追问 / 单测可注入收集器）
pub async fn chat_stream_emit<F>(
    http: &reqwest::Client,
    req: CanonicalRequest,
    on_token: &mut F,
) -> Result<(), String>
where
    F: FnMut(String) -> Result<(), String>,
{
    let body = build_body(&req, true);
    let url = chat_url(&req.base_url);
    let resp = http
        .post(&url)
        .bearer_auth(&req.api_key)
        .json(&body)
        .send()
        .await
        .map_err(|e| format!("请求失败: {e}"))?;
    if !resp.status().is_success() {
        let status = resp.status();
        let text = resp.text().await.unwrap_or_default();
        return Err(format_llm_http_error(status.as_u16(), &text, &req.base_url));
    }
    let mut sse = resp.bytes_stream().eventsource();
    while let Some(item) = sse.next().await {
        let ev = item.map_err(|e| format!("SSE 错误: {e}"))?;
        if ev.data == "[DONE]" {
            break;
        }
        let v: Value = match serde_json::from_str(&ev.data) {
            Ok(v) => v,
            Err(_) => continue,
        };
        if let Some(delta) = v["choices"][0]["delta"]["content"].as_str() {
            if !delta.is_empty() {
                on_token(delta.to_string())?;
            }
        }
    }
    Ok(())
}

fn chat_url(base: &str) -> String {
    let b = base.trim_end_matches('/');
    if b.ends_with("/chat/completions") {
        b.to_string()
    } else {
        format!("{b}/chat/completions")
    }
}

pub fn parse_chat_response(v: &Value) -> ChatResponse {
    let choice = &v["choices"][0];
    let finish = choice["finish_reason"]
        .as_str()
        .unwrap_or("")
        .to_string();
    let msg = &choice["message"];
    let content = extract_message_content_from_msg(msg);
    let mut tool_calls = Vec::new();
    if let Some(arr) = msg["tool_calls"].as_array() {
        for (i, tc) in arr.iter().enumerate() {
            let id = tc["id"]
                .as_str()
                .map(|s| s.to_string())
                .unwrap_or_else(|| format!("call_{i}"));
            let name = tc["function"]["name"]
                .as_str()
                .or_else(|| tc["name"].as_str())
                .unwrap_or("")
                .to_string();
            let arguments = if let Some(s) = tc["function"]["arguments"].as_str() {
                s.to_string()
            } else if tc["function"]["arguments"].is_object() {
                tc["function"]["arguments"].to_string()
            } else {
                tc["arguments"].as_str().unwrap_or("{}").to_string()
            };
            if !name.is_empty() {
                tool_calls.push(ToolCall {
                    id,
                    name,
                    arguments,
                });
            }
        }
    }
    ChatResponse {
        content,
        tool_calls,
        finish_reason: finish,
    }
}

fn extract_message_content_from_msg(msg: &Value) -> String {
    if let Some(s) = msg["content"].as_str() {
        return strip_think_tags(s);
    }
    if let Some(arr) = msg["content"].as_array() {
        let mut out = String::new();
        for part in arr {
            if let Some(t) = part["text"].as_str() {
                out.push_str(t);
            } else if let Some(t) = part.as_str() {
                out.push_str(t);
            }
        }
        return strip_think_tags(&out);
    }
    String::new()
}

pub fn strip_think_tags(s: &str) -> String {
    let mut out = s.to_string();
    while let Some(start) = out.find("<think>") {
        if let Some(rel_end) = out[start..].find("</think>") {
            let end = start + rel_end + "</think>".len();
            out.replace_range(start..end, "");
        } else {
            out.replace_range(start.., "");
            break;
        }
    }
    out.trim().to_string()
}

fn format_llm_http_error(status: u16, body: &str, base_url: &str) -> String {
    let hint = if body.contains("2049") || body.contains("invalid api key") {
        if base_url.contains("minimax.io") {
            "（国内 Key 请用「MiniMax 国内」provider / api.minimaxi.com，不能打国际站）"
        } else {
            "（Key 无效或未携带正确 Authorization）"
        }
    } else if body.contains("1004") || body.contains("authorized_error") {
        "（鉴权失败：检查 Key 是否属于该端点区域、钥匙串是否可读）"
    } else if body.contains("1008") {
        "（余额不足）"
    } else if body.contains("2013") {
        "（参数错误：检查 model 名，国内请用 MiniMax-M3）"
    } else {
        ""
    };
    let short = if body.len() > 400 {
        format!("{}…", &body[..400])
    } else {
        body.to_string()
    };
    format!("LLM 返回 {status}: {short}{hint}")
}

fn build_body(req: &CanonicalRequest, stream: bool) -> Value {
    use crate::llm::provider::Message;
    let mut messages: Vec<Value> = Vec::new();
    if let Some(sys) = &req.system_prompt {
        // 与 Message::system 同源构造，避免手写 role 字符串分叉
        let sys_msg = Message::system(sys.as_str());
        messages.push(serde_json::json!({
            "role": sys_msg.role,
            "content": sys_msg.content,
        }));
    }
    for m in &req.messages {
        let mut obj = serde_json::Map::new();
        obj.insert("role".into(), Value::String(m.role.clone()));
        // tool 消息 content 必为 string；assistant 可空
        obj.insert("content".into(), Value::String(m.content.clone()));
        if let Some(ref tc) = m.tool_calls {
            obj.insert("tool_calls".into(), tc.clone());
        }
        if let Some(ref id) = m.tool_call_id {
            obj.insert("tool_call_id".into(), Value::String(id.clone()));
        }
        if let Some(ref name) = m.name {
            obj.insert("name".into(), Value::String(name.clone()));
        }
        messages.push(Value::Object(obj));
    }

    let is_minimax = req.base_url.contains("minimax");
    let mut body = serde_json::json!({
        "model": req.model,
        "stream": stream,
        "messages": messages,
        "temperature": req.temperature.unwrap_or(0.7),
    });

    if let Some(ref tools) = req.tools {
        body["tools"] = tools.clone();
    }
    if let Some(ref tc) = req.tool_choice {
        body["tool_choice"] = tc.clone();
    }

    if is_minimax {
        let model_l = req.model.to_ascii_lowercase();
        if model_l.contains("m3") || model_l.contains("minimax-m3") {
            body["thinking"] = serde_json::json!({ "type": "disabled" });
        }
        let cap = req.max_tokens.unwrap_or(if stream { 4096 } else { 2048 });
        body["max_completion_tokens"] = serde_json::json!(cap);
        body["max_tokens"] = serde_json::json!(cap);
    } else if let Some(mt) = req.max_tokens {
        body["max_tokens"] = serde_json::json!(mt);
    }

    body
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn strip_think_works() {
        let s = "<think>secret</think>\n\nOK";
        assert_eq!(strip_think_tags(s), "OK");
    }

    #[test]
    fn parse_tool_calls_from_openai_shape() {
        let v = serde_json::json!({
            "choices": [{
                "finish_reason": "tool_calls",
                "message": {
                    "role": "assistant",
                    "content": null,
                    "tool_calls": [{
                        "id": "call_1",
                        "type": "function",
                        "function": {
                            "name": "load_skills",
                            "arguments": "{\"skill_ids\":[\"1.2\",\"1.4\"]}"
                        }
                    }]
                }
            }]
        });
        let r = parse_chat_response(&v);
        assert_eq!(r.tool_calls.len(), 1);
        assert_eq!(r.tool_calls[0].name, "load_skills");
        assert!(r.tool_calls[0].arguments.contains("1.2"));
    }
}
