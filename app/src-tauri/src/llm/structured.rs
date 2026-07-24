//! Reliable structured JSON from LLM: validate → repair retry → clear errors.
//! 多轮 tool：`load_skills` + 实体/关系 CRUD → 再产最终业务 JSON。

use crate::llm::entity_tools::{self, ToolContext, ToolExecResult};
use crate::llm::skills::{self, SkillCard};
use crate::llm::{openai_compat, CanonicalRequest, Message};
use crate::secrets;
use crate::state::{find_provider, is_minimax, normalize_model, PROVIDERS};
use serde_json::json;

const MAX_PARSE_RETRIES: u32 = 2;

/// Resolved credentials + endpoint for an LLM call.
#[derive(Clone, Debug)]
pub struct LlmEndpoint {
    pub provider_id: String,
    pub base_url: String,
    pub api_key: String,
    pub model: String,
}

/// Pick provider: explicit if has key → else prefer minimax-cn → any with key.
pub fn resolve_endpoint(
    provider: Option<&str>,
    model: Option<&str>,
) -> Result<LlmEndpoint, String> {
    if std::env::var("MAGE_HELPER_FORCE_OFFLINE")
        .map(|v| v == "1" || v.eq_ignore_ascii_case("true"))
        .unwrap_or(false)
    {
        return Err("MAGE_HELPER_FORCE_OFFLINE=1".into());
    }
    // 1) explicit provider
    if let Some(pid) = provider {
        if let Some(ep) = endpoint_if_ready(pid, model)? {
            return Ok(ep);
        }
        // explicit but no key: try fallback with clear message chain
        if let Some(fb) = first_ready_endpoint(model)? {
            return Ok(fb);
        }
        return Err(format!(
            "未配置 provider「{pid}」的 API Key。请到设置保存 Key；国内 MiniMax 请选「MiniMax 国内」。"
        ));
    }
    // 2) preferred order
    for pid in ["minimax-cn", "minimax", "deepseek", "kimi", "glm", "openai"] {
        if let Some(ep) = endpoint_if_ready(pid, model)? {
            return Ok(ep);
        }
    }
    // 3) any with key
    if let Some(ep) = first_ready_endpoint(model)? {
        return Ok(ep);
    }
    Err("未配置任何 API Key。请到设置 · BYOK 添加；国内用 MiniMax 国内 + MiniMax-M3。".into())
}

fn endpoint_if_ready(provider_id: &str, model: Option<&str>) -> Result<Option<LlmEndpoint>, String> {
    let Some(preset) = find_provider(provider_id) else {
        return Ok(None);
    };
    let Some(api_key) = secrets::get_key(provider_id)? else {
        return Ok(None);
    };
    if api_key.trim().is_empty() {
        return Ok(None);
    }
    let model = normalize_model(
        model
            .map(|s| s.trim())
            .filter(|s| !s.is_empty())
            .unwrap_or(preset.default_model),
    );
    Ok(Some(LlmEndpoint {
        provider_id: provider_id.to_string(),
        base_url: preset.base_url.to_string(),
        api_key,
        model,
    }))
}

fn first_ready_endpoint(model: Option<&str>) -> Result<Option<LlmEndpoint>, String> {
    for p in PROVIDERS {
        if let Some(ep) = endpoint_if_ready(p.id, model)? {
            return Ok(Some(ep));
        }
    }
    Ok(None)
}

pub fn classify_llm_error(err: &str) -> String {
    let e = err.to_lowercase();
    if e.contains("1004") || e.contains("2049") || e.contains("authorized") || e.contains("invalid api key")
    {
        if e.contains("minimax.io") || err.contains("minimax.io") {
            return format!(
                "{err}\n提示：国内 Key 必须用「MiniMax 国内」(api.minimaxi.com)，不能打国际站。"
            );
        }
        return format!("{err}\n提示：鉴权失败，请检查 Key 是否对应正确端点，并在设置里重新保存/测试。");
    }
    if e.contains("1008") || e.contains("余额") || e.contains("insufficient") {
        return format!("{err}\n提示：账户余额不足，请到 MiniMax 开放平台充值。");
    }
    if e.contains("2013") || e.contains("参数") {
        return format!("{err}\n提示：参数错误，请确认模型名为 MiniMax-M3（大小写敏感）。");
    }
    if e.contains("timeout") || e.contains("timed out") || e.contains("连接") {
        return format!("{err}\n提示：网络超时，请检查代理/防火墙后重试。");
    }
    if e.contains("json") || e.contains("parse") || e.contains("missing") {
        return format!("{err}\n提示：模型输出格式不稳，已尝试修复重试；仍失败将用离线方案。");
    }
    err.to_string()
}

/// Call LLM and parse with repair retries. `parse` converts raw text → T.
/// 无 Skill tool（分享/改写/enrich 等仍走此路径）。
pub async fn chat_structured<T, F>(
    http: &reqwest::Client,
    endpoint: &LlmEndpoint,
    system: &str,
    user: &str,
    temperature: f32,
    max_tokens: u32,
    parse: F,
) -> Result<(T, String), String>
where
    F: Fn(&str) -> Result<T, String>,
{
    let mut last_raw = String::new();
    let mut last_parse_err = String::new();

    for attempt in 0..=MAX_PARSE_RETRIES {
        let (sys, usr) = if attempt == 0 {
            (system.to_string(), user.to_string())
        } else {
            (
                format!(
                    "{system}\n\n【严格】上一次输出无法解析为合法 JSON。\
                     本次只输出一个 JSON 对象，不要 markdown 代码块，不要解释，不要 <think>。"
                ),
                format!(
                    "{user}\n\n上一次原始输出片段（供修正，勿照抄错误）：\n{}\n\n解析错误：{last_parse_err}\n请重新输出完整合法 JSON。",
                    truncate(&last_raw, 800)
                ),
            )
        };

        let req = CanonicalRequest {
            base_url: endpoint.base_url.clone(),
            api_key: endpoint.api_key.clone(),
            model: endpoint.model.clone(),
            messages: vec![Message::user(usr)],
            system_prompt: Some(sys),
            temperature: Some(if attempt == 0 { temperature } else { 0.1 }),
            max_tokens: Some(max_tokens),
            tools: None,
            tool_choice: None,
        };

        let raw = openai_compat::chat(http, req)
            .await
            .map_err(|e| classify_llm_error(&e))?;
        last_raw = raw.clone();

        match parse(&raw) {
            Ok(v) => {
                let note = format!(
                    "已用 {} · {}{}",
                    endpoint.provider_id,
                    endpoint.model,
                    if attempt > 0 {
                        format!("（JSON 修复重试 {attempt} 次）")
                    } else {
                        String::new()
                    }
                );
                return Ok((v, note));
            }
            Err(pe) => {
                last_parse_err = pe;
            }
        }
    }

    Err(classify_llm_error(&format!(
        "模型输出无法解析为结构化 JSON（重试 {MAX_PARSE_RETRIES} 次后仍失败）: {last_parse_err}"
    )))
}

/// 多轮 Tool 路径（Skill + 实体 CRUD）：
/// 1) tools = load_skills + 实体/关系 tools
/// 2) 模型 tool_call（或伪 JSON tool）→ 本地 execute → 回注
/// 3) 达上限或已有 skill 详情且模型可结束 → 终局业务 JSON
///
/// `tool_ctx.allow_writes` 控制是否允许改实体；`case_id` 作为默认绑定目标。
#[allow(dead_code)]
pub async fn chat_structured_with_skill_tools<T, F>(
    http: &reqwest::Client,
    endpoint: &LlmEndpoint,
    task_hint: &str,
    final_format_system: &str,
    user: &str,
    temperature: f32,
    max_tokens: u32,
    parse: F,
) -> Result<(T, String, Vec<&'static SkillCard>), String>
where
    F: Fn(&str) -> Result<T, String>,
{
    chat_structured_with_tools(
        http,
        endpoint,
        task_hint,
        final_format_system,
        user,
        temperature,
        max_tokens,
        &ToolContext {
            case_id: None,
            allow_writes: true,
        },
        parse,
    )
    .await
}

/// 带完整 ToolContext 的多轮编排（供 services 传入当前 case_id）
pub async fn chat_structured_with_tools<T, F>(
    http: &reqwest::Client,
    endpoint: &LlmEndpoint,
    task_hint: &str,
    final_format_system: &str,
    user: &str,
    temperature: f32,
    max_tokens: u32,
    tool_ctx: &ToolContext,
    parse: F,
) -> Result<(T, String, Vec<&'static SkillCard>), String>
where
    F: Fn(&str) -> Result<T, String>,
{
    let tools = entity_tools::all_tool_defs();
    let route_system = skills::system_skill_routing_preamble(task_hint);

    let mut messages = vec![Message::user(user)];
    let mut loaded: Vec<&'static SkillCard> = Vec::new();
    let mut tool_tags: Vec<String> = Vec::new();
    let mut tool_rounds = 0u32;
    const MAX_TOOL_ROUNDS: u32 = 6;

    // ── Tool 轮 ──
    loop {
        if tool_rounds >= MAX_TOOL_ROUNDS {
            break;
        }

        let req = CanonicalRequest {
            base_url: endpoint.base_url.clone(),
            api_key: endpoint.api_key.clone(),
            model: endpoint.model.clone(),
            messages: messages.clone(),
            system_prompt: Some(route_system.clone()),
            temperature: Some(temperature),
            max_tokens: Some(max_tokens.min(2500)),
            tools: Some(tools.clone()),
            tool_choice: Some(json!("auto")),
        };

        let resp = openai_compat::chat_raw(http, req)
            .await
            .map_err(|e| classify_llm_error(&e))?;

        // 收集本轮要执行的 tool：原生 + 伪 JSON
        let mut planned: Vec<(String, String, String)> = Vec::new(); // name, args, call_id
        if !resp.tool_calls.is_empty() {
            for t in &resp.tool_calls {
                planned.push((t.name.clone(), t.arguments.clone(), t.id.clone()));
            }
        } else {
            for (i, (name, args)) in entity_tools::parse_pseudo_tool_calls(&resp.content)
                .into_iter()
                .enumerate()
            {
                planned.push((name, args, format!("pseudo_{i}")));
            }
            // 兼容仅 skill_ids 选卡
            if planned.is_empty() {
                if let Some(ids) = skills::parse_skill_ids_from_content(&resp.content) {
                    planned.push((
                        "load_skills".into(),
                        json!({ "skill_ids": ids }).to_string(),
                        "pseudo_skills".into(),
                    ));
                }
            }
        }

        if !planned.is_empty() {
            // 回注 assistant tool_calls（OpenAI 形状）
            let tc_val = json!(planned
                .iter()
                .map(|(name, args, id)| {
                    json!({
                        "id": id,
                        "type": "function",
                        "function": { "name": name, "arguments": args }
                    })
                })
                .collect::<Vec<_>>());
            if resp.tool_calls.is_empty() {
                // 伪 tool：先记下 assistant 文本
                if !resp.content.trim().is_empty() {
                    messages.push(Message::assistant(resp.content.clone()));
                }
            }
            messages.push(Message::assistant_tools(tc_val));

            let mut any_skill = false;
            for (name, args, id) in &planned {
                let exec = entity_tools::execute_tool(tool_ctx, name, args);
                merge_loaded(&mut loaded, &exec);
                if !exec.note_tag.is_empty() {
                    tool_tags.push(exec.note_tag.clone());
                }
                if exec.name == "load_skills" {
                    any_skill = true;
                }
                messages.push(Message::tool_result(id, &exec.body));
            }
            tool_rounds += 1;

            // 若已加载 skill 且本轮只有读操作、模型可能准备终局：再给一轮机会
            // 达到上限则 break
            if tool_rounds >= MAX_TOOL_ROUNDS {
                break;
            }
            // 若刚 load 了 skill 且没有写需求，可提示继续或终局——仍 continue 让模型决定
            let _ = any_skill;
            continue;
        }

        // 无 tool：若已是合法最终 JSON
        if parse(&resp.content).is_ok() {
            if loaded.is_empty() {
                loaded = skills::offline_default_skills();
            }
            let note = format_tool_note(&loaded, &tool_tags, endpoint, tool_rounds, 0);
            return Ok((parse(&resp.content).unwrap(), note, loaded));
        }

        // 无 tool 且未成 JSON：注入默认 skill，进入终局
        if loaded.is_empty() {
            let defaults = skills::offline_default_skills();
            let ids: Vec<String> = defaults.iter().map(|c| c.id.to_string()).collect();
            let args = json!({ "skill_ids": ids, "reason": "模型未 load_skills，使用默认穿透" })
                .to_string();
            let exec = entity_tools::execute_tool(tool_ctx, "load_skills", &args);
            merge_loaded(&mut loaded, &exec);
            tool_tags.push(exec.note_tag);
            messages.push(Message::assistant(
                resp.content.chars().take(400).collect::<String>(),
            ));
            messages.push(Message::user(format!(
                "你未正确使用 tools。已加载默认 Skill：\n{}\n若还需改实体请继续 tool；否则输出最终业务 JSON。",
                exec.body
            )));
        }
        break;
    }

    if loaded.is_empty() {
        loaded = skills::offline_default_skills();
    }

    // ── 终局 ──
    let final_system = skills::system_final_with_loaded_skills(final_format_system, &loaded);
    let mut last_raw = String::new();
    let mut last_parse_err = String::new();

    for attempt in 0..=MAX_PARSE_RETRIES {
        let mut final_messages = messages.clone();
        if attempt > 0 {
            final_messages.push(Message::user(format!(
                "上一次输出无法解析：{last_parse_err}\n片段：{}\n请只输出一个合法 JSON 对象。",
                truncate(&last_raw, 600)
            )));
        } else {
            final_messages.push(Message::user(
                "工具阶段结束。现在只输出最终业务 JSON（不要 markdown 围栏，不要解释，不要再 call tool）。",
            ));
        }

        let req = CanonicalRequest {
            base_url: endpoint.base_url.clone(),
            api_key: endpoint.api_key.clone(),
            model: endpoint.model.clone(),
            messages: final_messages,
            system_prompt: Some(final_system.clone()),
            temperature: Some(if attempt == 0 { temperature } else { 0.1 }),
            max_tokens: Some(max_tokens),
            tools: None,
            tool_choice: None,
        };

        let raw = openai_compat::chat(http, req)
            .await
            .map_err(|e| classify_llm_error(&e))?;
        last_raw = raw.clone();
        match parse(&raw) {
            Ok(v) => {
                let note = format_tool_note(&loaded, &tool_tags, endpoint, tool_rounds, attempt);
                return Ok((v, note, loaded));
            }
            Err(e) => last_parse_err = e,
        }
    }

    Err(classify_llm_error(&format!(
        "多轮 Tool 后仍无法解析 JSON: {last_parse_err}"
    )))
}

fn merge_loaded(loaded: &mut Vec<&'static SkillCard>, exec: &ToolExecResult) {
    for c in &exec.loaded_skills {
        if !loaded.iter().any(|x| x.id == c.id) {
            loaded.push(*c);
        }
    }
}

fn format_tool_note(
    loaded: &[&SkillCard],
    tool_tags: &[String],
    endpoint: &LlmEndpoint,
    tool_rounds: u32,
    repair: u32,
) -> String {
    let mut parts = vec![skills::route_summary(loaded)];
    if !tool_tags.is_empty() {
        let uniq: Vec<&str> = {
            let mut u = Vec::new();
            for t in tool_tags {
                if !u.contains(&t.as_str()) {
                    u.push(t.as_str());
                }
            }
            u
        };
        parts.push(format!("实体Tool:{}", uniq.join(",")));
    }
    parts.push(format!("已用 {} · {}", endpoint.provider_id, endpoint.model));
    if tool_rounds > 0 {
        parts.push(format!("Tool{tool_rounds}轮"));
    }
    if repair > 0 {
        parts.push(format!("JSON修复{repair}"));
    }
    parts.join(" · ")
}

/// 供单测：对一组模拟 tool_calls 执行真实 entity_tools 并拼接回注文本
pub fn apply_tool_calls_for_test(
    ctx: &ToolContext,
    calls: &[(String, String)],
) -> (Vec<ToolExecResult>, Vec<&'static SkillCard>) {
    let mut loaded = Vec::new();
    let mut results = Vec::new();
    for (name, args) in calls {
        let exec = entity_tools::execute_tool(ctx, name, args);
        merge_loaded(&mut loaded, &exec);
        results.push(exec);
    }
    (results, loaded)
}

fn truncate(s: &str, max: usize) -> String {
    let t: String = s.chars().take(max).collect();
    if s.chars().count() > max {
        format!("{t}…")
    } else {
        t
    }
}

#[allow(dead_code)]
pub fn provider_label(id: &str) -> &'static str {
    if is_minimax(id) {
        if id.ends_with("-cn") {
            "MiniMax 国内"
        } else {
            "MiniMax 国际"
        }
    } else {
        "当前模型"
    }
}

/// Unit-test helper: repair prompt shape doesn't panic.
#[cfg(test)]
mod tests {
    use super::*;
    use crate::services::create_manual_case;
    use crate::store::test_env::with_temp_data_dir;

    fn with_temp_env<F: FnOnce()>(f: F) {
        with_temp_data_dir(f);
    }

    #[test]
    fn classify_points_cn_key_on_intl() {
        let msg = classify_llm_error("LLM 返回 401: invalid api key (2049) minimax.io");
        assert!(msg.contains("国内") || msg.contains("minimaxi"));
    }

    #[test]
    fn truncate_works() {
        assert_eq!(truncate("abcdef", 3), "abc…");
        assert_eq!(truncate("ab", 5), "ab");
    }

    #[test]
    fn simulated_tool_loop_executes_shipped_services() {
        with_temp_env(|| {
            let c = create_manual_case(
                "loop".into(),
                "g".into(),
                "".into(),
                "张三催进度".into(),
            )
            .unwrap();
            let ctx = ToolContext {
                case_id: Some(c.id.clone()),
                allow_writes: true,
            };
            let calls = vec![
                (
                    "load_skills".into(),
                    r#"{"skill_ids":["1.2","1.4"]}"#.into(),
                ),
                (
                    "create_person".into(),
                    r#"{"name":"张三","roleHint":"老板","linkToCase":true}"#.into(),
                ),
                ("list_persons".into(), "{}".into()),
            ];
            let (results, loaded) = apply_tool_calls_for_test(&ctx, &calls);
            assert_eq!(results.len(), 3);
            assert!(results[0].ok && results[0].name == "load_skills");
            assert!(results[1].ok, "{}", results[1].body);
            assert!(results[2].body.contains("张三"));
            assert!(loaded.iter().any(|s| s.id == "1.2"));
            let case = crate::services::get_case(&c.id).unwrap();
            assert!(!case.person_ids.is_empty());
        });
    }

    #[test]
    fn routing_prompt_mentions_entity_and_skill_tools() {
        let p = skills::system_skill_routing_preamble("测试");
        assert!(p.contains("load_skills"));
        assert!(p.contains("list_persons") || p.contains("create_person"));
        assert!(p.contains("1.1"));
    }
}
