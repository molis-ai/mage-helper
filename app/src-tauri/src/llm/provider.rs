use serde::{Deserialize, Serialize};

#[derive(Clone, Serialize, Deserialize)]
pub struct Message {
    pub role: String, // system / user / assistant
    pub content: String,
}

/// LLM 调用的中立请求结构。M0 只走 OpenAI 兼容，M2 加 Anthropic 时复用此结构 + 翻译。
#[derive(Clone, Serialize, Deserialize)]
pub struct CanonicalRequest {
    pub base_url: String,
    pub api_key: String,
    pub model: String,
    pub messages: Vec<Message>,
    /// 若 messages 中无 system 角色，则作为 messages[0] system 注入
    pub system_prompt: Option<String>,
    pub temperature: Option<f32>,
}

/// 流式输出的单个 token 块，经 Tauri Channel 推送到前端。
#[derive(Serialize, Clone)]
pub struct TokenChunk {
    pub content: String,
}
