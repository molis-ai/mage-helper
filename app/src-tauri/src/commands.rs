use crate::calendar::{self, CalendarEvent};
use crate::llm::{self, CanonicalRequest, Message, TokenChunk};
use crate::secrets;
use crate::state::{find_provider, AppState, ProviderInfo, PROVIDERS};
use tauri::ipc::Channel;
use tauri::State;

/// 读取未来 N 分钟日历事件
#[tauri::command]
pub fn get_upcoming_events(minutes: i64) -> Result<Vec<CalendarEvent>, String> {
    calendar::upcoming_events(minutes)
}

/// 生成会前准备卡片（Skill 1.1 + 1.4）
#[tauri::command]
pub async fn prepare_meeting(
    state: State<'_, AppState>,
    provider: String,
    model: Option<String>,
    event: CalendarEvent,
) -> Result<String, String> {
    let preset = find_provider(&provider).ok_or("provider 不存在")?;
    let api_key = secrets::get_key(&provider)?
        .ok_or("未配置该 provider 的 API Key，请先在设置中添加")?;
    let model = model.unwrap_or_else(|| preset.default_model.to_string());

    let venue = event
        .meeting_url
        .as_ref()
        .or(event.location.as_ref())
        .map(|s| s.as_str())
        .unwrap_or("无");
    let attendees = if event.attendees.is_empty() {
        "无".to_string()
    } else {
        event.attendees.join("、")
    };
    let user_prompt = format!(
        "会议信息：\n- 标题：{}\n- 时间：{} 至 {}\n- 参会人：{}\n- 地点/链接：{}\n\n请基于方法论生成会前准备卡片。信息不全处明确标注需补充项，不要编造。",
        event.title, event.start, event.end, attendees, venue
    );

    let req = CanonicalRequest {
        base_url: preset.base_url.to_string(),
        api_key,
        model,
        messages: vec![Message {
            role: "user".into(),
            content: user_prompt,
        }],
        system_prompt: Some(llm::skills::system_prompt_for_meeting_prep()),
        temperature: Some(0.7),
    };
    llm::openai_compat::chat(&state.http, req).await
}

/// 流式对话追问
#[tauri::command]
pub async fn chat_stream(
    state: State<'_, AppState>,
    provider: String,
    model: Option<String>,
    message: String,
    history: Vec<Message>,
    on_token: Channel<TokenChunk>,
) -> Result<(), String> {
    let preset = find_provider(&provider).ok_or("provider 不存在")?;
    let api_key = secrets::get_key(&provider)?
        .ok_or("未配置该 provider 的 API Key")?;
    let model = model.unwrap_or_else(|| preset.default_model.to_string());

    let mut messages = history;
    messages.push(Message {
        role: "user".into(),
        content: message,
    });

    let req = CanonicalRequest {
        base_url: preset.base_url.to_string(),
        api_key,
        model,
        messages,
        system_prompt: Some(llm::skills::system_prompt_for_meeting_prep()),
        temperature: Some(0.7),
    };
    llm::openai_compat::chat_stream(&state.http, req, on_token).await
}

#[tauri::command]
pub fn save_api_key(provider: String, key: String) -> Result<(), String> {
    secrets::save_key(&provider, &key)
}

#[tauri::command]
pub fn delete_api_key(provider: String) -> Result<(), String> {
    secrets::delete_key(&provider)
}

#[tauri::command]
pub fn list_providers() -> Vec<ProviderInfo> {
    PROVIDERS
        .iter()
        .map(|p| ProviderInfo {
            id: p.id.into(),
            name: p.name.into(),
            base_url: p.base_url.into(),
            default_model: p.default_model.into(),
            has_key: secrets::get_key(p.id).unwrap_or(None).is_some(),
        })
        .collect()
}

/// 用一次最小请求验证 Key 可用
#[tauri::command]
pub async fn test_api_key(state: State<'_, AppState>, provider: String) -> Result<bool, String> {
    let preset = find_provider(&provider).ok_or("provider 不存在")?;
    let api_key = secrets::get_key(&provider)?
        .ok_or("未配置该 provider 的 API Key")?;
    let req = CanonicalRequest {
        base_url: preset.base_url.to_string(),
        api_key,
        model: preset.default_model.into(),
        messages: vec![Message {
            role: "user".into(),
            content: "回复：OK".into(),
        }],
        system_prompt: None,
        temperature: Some(0.0),
    };
    llm::openai_compat::chat(&state.http, req).await?;
    Ok(true)
}
