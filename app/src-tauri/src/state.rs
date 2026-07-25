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
    /// 设置页展示的默认模型说明（与 provider_model_hint 同源）
    pub model_hint: String,
    pub has_key: bool,
}

pub const PROVIDERS: &[ProviderPreset] = &[
    // OpenAI API 2026：GPT-5.6 系列（Sol 强 / Terra 均衡 / Luna 省）
    ProviderPreset {
        id: "openai",
        name: "OpenAI",
        base_url: "https://api.openai.com/v1",
        default_model: "gpt-5.6-terra",
    },
    // DeepSeek V4：官方 deepseek-v4-pro（强）/ deepseek-v4-flash（快）
    // deepseek-chat / deepseek-reasoner 已于 2026-07-24 退役
    ProviderPreset {
        id: "deepseek",
        name: "DeepSeek",
        base_url: "https://api.deepseek.com",
        default_model: "deepseek-v4-pro",
    },
    // Kimi 平台：kimi-k3 为当前旗舰（k2 系列已停更）
    ProviderPreset {
        id: "kimi",
        name: "月之暗面 Kimi",
        base_url: "https://api.moonshot.cn/v1",
        default_model: "kimi-k3",
    },
    // 智谱：日常推荐 glm-4.7 档；更高阶有 glm-5.x（额度更贵）
    ProviderPreset {
        id: "glm",
        name: "智谱 GLM",
        base_url: "https://open.bigmodel.cn/api/paas/v4",
        default_model: "glm-4.7",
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

/// 推荐默认模型文案（设置页/迁移提示）
pub fn provider_model_hint(provider_id: &str) -> &'static str {
    match provider_id {
        "deepseek" => "默认 deepseek-v4-pro（强）；更快可选 deepseek-v4-flash；旧 deepseek-chat 已退役",
        "minimax" | "minimax-cn" => "默认 MiniMax-M3（国内/国际端点勿混用 Key）",
        "kimi" => "默认 kimi-k3（当前旗舰；k2 系列已停更）",
        "glm" => "默认 glm-4.7（日常均衡）；复杂任务可试 glm-5.1",
        "openai" => "默认 gpt-5.6-terra（均衡）；更强 gpt-5.6-sol / 更省 gpt-5.6-luna",
        _ => "",
    }
}

/// Normalize user/model aliases to current public API ids.
pub fn normalize_model(model: &str) -> String {
    let t = model.trim();
    let lower = t.to_ascii_lowercase().replace('_', "-");
    match lower.as_str() {
        // MiniMax
        "minimax-m3" | "m3" => "MiniMax-M3".into(),
        "minimax-m2" | "m2" => "MiniMax-M2".into(),
        "minimax-m2.5" | "minimax-m2.5-highspeed" => t.to_string(),
        "minimax-m2.7" | "minimax-m2.7-highspeed" => t.to_string(),
        // DeepSeek V4（默认 pro；flash 仍可显式指定）
        "deepseek-v4-flash" | "deepseek-flash" => "deepseek-v4-flash".into(),
        "deepseek-chat" | "deepseek-v4" | "deepseek-reasoner" | "deepseek-v4-pro"
        | "deepseek-pro" | "deepseek-r1" => "deepseek-v4-pro".into(),
        // Kimi
        "kimi-k2" | "kimi-k2.5" | "moonshot-v1" | "moonshot-v1-8k" | "moonshot-v1-32k"
        | "moonshot-v1-128k" => "kimi-k3".into(),
        "kimi-k3" | "kimi-k2.6" | "kimi-k2.7-code" => t.to_string(),
        // 智谱
        "glm-4" | "glm-4-plus" | "glm-4.5" | "glm-4.6" => "glm-4.7".into(),
        "glm-4.7" | "glm-5" | "glm-5.1" | "glm-5.2" | "glm-4-flash" => t.to_string(),
        // OpenAI
        "gpt-4o-mini" | "gpt-4o" | "gpt-4.1-mini" | "gpt-5-mini" | "gpt-5.6-luna" => {
            if lower == "gpt-5.6-luna" || lower == "gpt-5.6-sol" || lower == "gpt-5.6-terra" {
                t.to_string()
            } else if lower.contains("luna") {
                "gpt-5.6-luna".into()
            } else if lower.contains("sol") {
                "gpt-5.6-sol".into()
            } else {
                // 旧 4o 系 → 均衡 5.6 terra
                "gpt-5.6-terra".into()
            }
        }
        "gpt-5.6-sol" | "gpt-5.6-terra" => t.to_string(),
        _ => t.to_string(),
    }
}

pub fn is_minimax(provider_id: &str) -> bool {
    provider_id == "minimax" || provider_id == "minimax-cn"
}

/// 默认模型是否仍为公开可用 id（单测用）
#[cfg(test)]
pub fn deepseek_default_model() -> &'static str {
    find_provider("deepseek")
        .map(|p| p.default_model)
        .unwrap_or("deepseek-v4-pro")
}

#[cfg(test)]
pub fn minimax_cn_default_model() -> &'static str {
    find_provider("minimax-cn")
        .map(|p| p.default_model)
        .unwrap_or("MiniMax-M3")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn deepseek_default_is_v4_pro() {
        let p = find_provider("deepseek").expect("deepseek preset");
        assert_eq!(p.default_model, "deepseek-v4-pro");
        assert_ne!(p.default_model, "deepseek-chat");
        assert_eq!(deepseek_default_model(), "deepseek-v4-pro");
    }

    #[test]
    fn other_provider_defaults_are_current() {
        assert_eq!(find_provider("minimax-cn").unwrap().default_model, "MiniMax-M3");
        assert_eq!(find_provider("minimax").unwrap().default_model, "MiniMax-M3");
        assert_eq!(minimax_cn_default_model(), "MiniMax-M3");
        assert_eq!(find_provider("kimi").unwrap().default_model, "kimi-k3");
        assert_eq!(find_provider("glm").unwrap().default_model, "glm-4.7");
        assert_eq!(find_provider("openai").unwrap().default_model, "gpt-5.6-terra");
    }

    #[test]
    fn normalize_maps_retired_deepseek_and_aliases() {
        assert_eq!(normalize_model("deepseek-chat"), "deepseek-v4-pro");
        assert_eq!(normalize_model("deepseek-reasoner"), "deepseek-v4-pro");
        assert_eq!(normalize_model("deepseek-v4"), "deepseek-v4-pro");
        assert_eq!(normalize_model("deepseek-v4-pro"), "deepseek-v4-pro");
        assert_eq!(normalize_model("deepseek-v4-flash"), "deepseek-v4-flash");
        assert_eq!(normalize_model("minimax-m3"), "MiniMax-M3");
        assert_eq!(normalize_model("MiniMax-M3"), "MiniMax-M3");
        assert_eq!(normalize_model("kimi-k2.5"), "kimi-k3");
        assert_eq!(normalize_model("glm-4.6"), "glm-4.7");
        assert_eq!(normalize_model("gpt-4o-mini"), "gpt-5.6-terra");
    }

    #[test]
    fn provider_hints_mention_v4() {
        assert!(provider_model_hint("deepseek").contains("v4-pro"));
        assert!(provider_model_hint("minimax-cn").contains("M3"));
        assert!(provider_model_hint("kimi").contains("k3"));
    }
}
