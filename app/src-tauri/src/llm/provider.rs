use serde::{Deserialize, Serialize};
use serde_json::Value;

#[derive(Clone, Serialize, Deserialize, Debug, Default)]
pub struct Message {
    pub role: String, // system / user / assistant / tool
    #[serde(default)]
    pub content: String,
    /// assistant 发起 tool 时带上
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tool_calls: Option<Value>,
    /// tool 回执时带上，对应 tool_calls[].id
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tool_call_id: Option<String>,
    /// 可选：function 名
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
}

impl Message {
    pub fn system(content: impl Into<String>) -> Self {
        Self {
            role: "system".into(),
            content: content.into(),
            ..Default::default()
        }
    }
    pub fn user(content: impl Into<String>) -> Self {
        Self {
            role: "user".into(),
            content: content.into(),
            ..Default::default()
        }
    }
    pub fn assistant(content: impl Into<String>) -> Self {
        Self {
            role: "assistant".into(),
            content: content.into(),
            ..Default::default()
        }
    }
    pub fn assistant_tools(tool_calls: Value) -> Self {
        Self {
            role: "assistant".into(),
            content: String::new(),
            tool_calls: Some(tool_calls),
            ..Default::default()
        }
    }
    pub fn tool_result(tool_call_id: impl Into<String>, content: impl Into<String>) -> Self {
        Self {
            role: "tool".into(),
            content: content.into(),
            tool_call_id: Some(tool_call_id.into()),
            ..Default::default()
        }
    }
}

/// LLM 调用的中立请求结构。
#[derive(Clone, Serialize, Deserialize, Debug)]
pub struct CanonicalRequest {
    pub base_url: String,
    pub api_key: String,
    pub model: String,
    pub messages: Vec<Message>,
    /// 若 messages 中无 system 角色，则作为 messages[0] system 注入
    pub system_prompt: Option<String>,
    pub temperature: Option<f32>,
    #[serde(default)]
    pub max_tokens: Option<u32>,
    /// OpenAI-compatible tools 定义
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tools: Option<Value>,
    /// auto | required | none | specific
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tool_choice: Option<Value>,
}

/// 流式输出的单个 token 块，经 Tauri Channel 推送到前端。
#[derive(Serialize, Clone)]
pub struct TokenChunk {
    pub content: String,
}

/// 单次 chat 结果（含 tool_calls）
#[derive(Clone, Debug, Default)]
pub struct ChatResponse {
    pub content: String,
    pub tool_calls: Vec<ToolCall>,
    /// finish_reason: stop | tool_calls | …
    /// 解析自 API；tool 循环优先看 `tool_calls` 非空，本字段供日志/调试与兼容
    #[allow(dead_code)]
    pub finish_reason: String,
}

#[derive(Clone, Debug)]
pub struct ToolCall {
    pub id: String,
    pub name: String,
    pub arguments: String,
}
