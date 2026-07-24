use serde::Serialize;

/// 应用共享状态。reqwest::Client 内部带连接池且 Clone+Send+Sync，无需锁。
#[derive(Clone)]
pub struct AppState {
    pub http: reqwest::Client,
}

impl AppState {
    pub fn new() -> Self {
        Self {
            http: reqwest::Client::new(),
        }
    }
}

/// OpenAI 兼容 provider 预设。base_url 统一存到"端点前一层"，
/// 调用时拼接 `/chat/completions`。通义因需 WorkspaceId 暂不预设。
pub struct ProviderPreset {
    pub id: &'static str,
    pub name: &'static str,
    pub base_url: &'static str,
    pub default_model: &'static str,
}

#[derive(Serialize)]
pub struct ProviderInfo {
    pub id: String,
    pub name: String,
    pub base_url: String,
    pub default_model: String,
    pub has_key: bool,
}

pub const PROVIDERS: &[ProviderPreset] = &[
    ProviderPreset {
        id: "openai",
        name: "OpenAI",
        base_url: "https://api.openai.com/v1",
        default_model: "gpt-4o-mini",
    },
    ProviderPreset {
        id: "deepseek",
        name: "DeepSeek",
        base_url: "https://api.deepseek.com",
        default_model: "deepseek-chat",
    },
    ProviderPreset {
        id: "kimi",
        name: "月之暗面 Kimi",
        base_url: "https://api.moonshot.cn/v1",
        default_model: "kimi-k3",
    },
    ProviderPreset {
        id: "glm",
        name: "智谱 GLM",
        base_url: "https://open.bigmodel.cn/api/paas/v4",
        default_model: "glm-4.6",
    },
    // MiniMax 国际站（api.minimax.io）。国内 Key 请用 minimax-cn。
    ProviderPreset {
        id: "minimax",
        name: "MiniMax 国际",
        base_url: "https://api.minimax.io/v1",
        default_model: "MiniMax-M3",
    },
    // 国内开放平台 https://platform.minimaxi.com
    ProviderPreset {
        id: "minimax-cn",
        name: "MiniMax 国内",
        base_url: "https://api.minimaxi.com/v1",
        default_model: "MiniMax-M3",
    },
];

pub fn find_provider(id: &str) -> Option<&'static ProviderPreset> {
    PROVIDERS.iter().find(|p| p.id == id)
}

/// Normalize user/model aliases (minimax-m3 → MiniMax-M3).
pub fn normalize_model(model: &str) -> String {
    let t = model.trim();
    let lower = t.to_ascii_lowercase();
    match lower.as_str() {
        "minimax-m3" | "minimax_m3" | "m3" => "MiniMax-M3".into(),
        "minimax-m2" | "minimax_m2" | "m2" => "MiniMax-M2".into(),
        "minimax-m2.5" | "minimax-m2.5-highspeed" => t.to_string(),
        "minimax-m2.7" | "minimax-m2.7-highspeed" => t.to_string(),
        _ => t.to_string(),
    }
}

pub fn is_minimax(provider_id: &str) -> bool {
    provider_id == "minimax" || provider_id == "minimax-cn"
}
