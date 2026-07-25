//! 实体与关系 CRUD 的 LLM Tool：定义 schema + 解析参数 + 分发到 shipped services。
//! 所有写操作落 JSON store；非法参数返回明确错误字符串，不 panic。

use crate::llm::skills;
use crate::services;
use serde_json::{json, Value};

/// 当前会话上下文（绑定默认 case，限制误删）
#[derive(Debug, Clone, Default)]
pub struct ToolContext {
    pub case_id: Option<String>,
    /// 本轮是否允许写实体（enrich/advice 可 true；纯只读场景 false）
    pub allow_writes: bool,
}

/// 一次 tool 执行结果（回注 messages）
#[derive(Debug, Clone)]
pub struct ToolExecResult {
    pub name: String,
    /// 供调用方/单测断言；tool 循环目前以 body 回注为主
    #[allow(dead_code)]
    pub ok: bool,
    pub body: String,
    /// 若 load_skills，附带卡列表（其它 tool 为空）
    pub loaded_skills: Vec<&'static skills::SkillCard>,
    /// 人类可读标签，用于 pipeline_note
    pub note_tag: String,
}

/// 全部可供 LLM 使用的 tools（OpenAI function 数组）
pub fn all_tool_defs() -> Value {
    json!([
        skills::load_skills_tool_def(),
        tool_list_persons(),
        tool_list_projects(),
        tool_list_cases(),
        tool_get_person(),
        tool_get_project(),
        tool_get_case_context(),
        tool_create_person(),
        tool_create_project(),
        tool_update_person(),
        tool_update_project(),
        tool_link_person(),
        tool_link_project(),
        tool_unlink_person(),
        tool_unlink_project(),
        tool_delete_person(),
        tool_delete_project(),
        tool_list_person_relations(),
        tool_upsert_person_relation(),
        tool_delete_person_relation(),
        tool_set_case_notes(),
        tool_set_case_goal(),
    ])
}

fn tool_list_person_relations() -> Value {
    json!({
        "type": "function",
        "function": {
            "name": "list_person_relations",
            "description": "列出人物↔人物关系（有向：from 对 to 的类型，如汇报/平级/客户）。可按 personId 过滤。维护关系前先 list。",
            "parameters": {
                "type": "object",
                "properties": {
                    "personId": { "type": "string", "description": "只看与此人相关的边；空=全部" }
                }
            }
        }
    })
}

fn tool_upsert_person_relation() -> Value {
    json!({
        "type": "function",
        "function": {
            "name": "upsert_person_relation",
            "description": "创建或更新人物关系。有向：fromPerson 对 toPerson 的关系 kind（汇报=from 向 to 汇报）。同一 from→to 只保留一条，重复调用则更新 kind/note。",
            "parameters": {
                "type": "object",
                "properties": {
                    "fromPersonId": { "type": "string" },
                    "fromName": { "type": "string", "description": "无 id 时用精确姓名" },
                    "toPersonId": { "type": "string" },
                    "toName": { "type": "string" },
                    "kind": { "type": "string", "description": "汇报/平级/下属/客户/合作/其他" },
                    "note": { "type": "string" }
                }
            }
        }
    })
}

fn tool_delete_person_relation() -> Value {
    json!({
        "type": "function",
        "function": {
            "name": "delete_person_relation",
            "description": "按关系 id 删除一条人物关系边。",
            "parameters": {
                "type": "object",
                "properties": {
                    "relationId": { "type": "string" }
                },
                "required": ["relationId"]
            }
        }
    })
}

fn tool_list_persons() -> Value {
    json!({
        "type": "function",
        "function": {
            "name": "list_persons",
            "description": "列出本地人物档案（id/姓名/角色/合作方式/关心点/备注摘要/关联事情数）。拆局前若材料出现人名，应 list 查是否已有档案再 create/update。禁止编造 id。可选 query 按姓名/角色/备注过滤。",
            "parameters": {
                "type": "object",
                "properties": {
                    "query": { "type": "string", "description": "可选关键词：姓名、角色、备注子串" }
                }
            }
        }
    })
}

fn tool_list_projects() -> Value {
    json!({
        "type": "function",
        "function": {
            "name": "list_projects",
            "description": "列出本地项目档案（id/名称/目标/风险·卡点·决策摘要/关联事情数）。材料提到项目名、交付、排期时先 list/get 再写。可选 query 按名称/目标/风险过滤。",
            "parameters": {
                "type": "object",
                "properties": {
                    "query": { "type": "string", "description": "可选关键词：项目名、目标、风险、卡点子串" }
                }
            }
        }
    })
}

fn tool_list_cases() -> Value {
    json!({
        "type": "function",
        "function": {
            "name": "list_cases",
            "description": "列出本地事情（case）摘要：id/标题/状态/目标/已挂人物·项目数。用于关联历史、查重、避免重复建档。可按 status 或 query 过滤。",
            "parameters": {
                "type": "object",
                "properties": {
                    "status": {
                        "type": "string",
                        "description": "可选：need_action|need_input|need_intent|waiting|resolved|abandoned|draft 等"
                    },
                    "query": { "type": "string", "description": "可选：标题/目标/输入子串" },
                    "limit": { "type": "integer", "description": "最多返回条数，默认 20，最大 40" }
                }
            }
        }
    })
}

fn tool_get_person() -> Value {
    json!({
        "type": "function",
        "function": {
            "name": "get_person",
            "description": "读取人物完整画像：角色、怎么合作、关心什么、备注、近况、关联事情（标题/状态/目标）、人物关系边。写话术前若此人与本案相关，应 get 以适配对方风格。",
            "parameters": {
                "type": "object",
                "properties": {
                    "personId": { "type": "string", "description": "人物 id（优先）" },
                    "name": { "type": "string", "description": "精确姓名（无 id 时用，须与 list 一致）" }
                }
            }
        }
    })
}

fn tool_get_project() -> Value {
    json!({
        "type": "function",
        "function": {
            "name": "get_project",
            "description": "读取项目完整上下文：目标、风险、卡点、决策点、关联事情进展（开放/已结束计数）。方案/风险提醒前应对相关项目 get，把卡点写进 caution。",
            "parameters": {
                "type": "object",
                "properties": {
                    "projectId": { "type": "string" },
                    "name": { "type": "string", "description": "精确项目名" }
                }
            }
        }
    })
}

fn tool_get_case_context() -> Value {
    json!({
        "type": "function",
        "function": {
            "name": "get_case_context",
            "description": "读取事情完整上下文：标题/状态/目标/用户判断/事实条/输入与材料摘要/已挂人物与项目（解析成姓名）/当前方案判断与话术截断。link 前不确定 case 时先调用。不传 caseId 则用当前会话 case。",
            "parameters": {
                "type": "object",
                "properties": {
                    "caseId": { "type": "string", "description": "可选；默认当前工作 case" }
                }
            }
        }
    })
}

fn tool_create_person() -> Value {
    json!({
        "type": "function",
        "function": {
            "name": "create_person",
            "description": "新建人物档案。姓名必填且不可与已有重名。请尽量填写 roleHint（角色）、howToWork（怎么跟他合作）、caresAbout（他关心什么）、notes（从材料提炼的要点），便于后续话术适配。默认 linkToCase=true 挂到当前 case。",
            "parameters": {
                "type": "object",
                "properties": {
                    "name": { "type": "string", "description": "真实称呼，与材料一致" },
                    "roleHint": { "type": "string", "description": "如：直属老板/跨部门产品/客户对接人" },
                    "howToWork": { "type": "string", "description": "沟通偏好：要数据/要结论/怕冲突等" },
                    "caresAbout": { "type": "string", "description": "TA 真正在意的结果或风险" },
                    "notes": { "type": "string", "description": "从本案材料提炼的关键信息，勿空话" },
                    "linkToCase": { "type": "boolean", "description": "默认 true：挂到当前 case" }
                },
                "required": ["name"]
            }
        }
    })
}

fn tool_create_project() -> Value {
    json!({
        "type": "function",
        "function": {
            "name": "create_project",
            "description": "新建项目档案。名称必填且不可重名。请写清 goal（一句话目标）、risks（风险）、blockers（当前卡点）、decisions（待决策），从材料提炼，勿空壳项目。默认 linkToCase=true。",
            "parameters": {
                "type": "object",
                "properties": {
                    "name": { "type": "string", "description": "项目/事项名，与材料一致" },
                    "goal": { "type": "string", "description": "一句话目标/成功标准" },
                    "risks": { "type": "array", "items": { "type": "string" }, "description": "风险列表" },
                    "blockers": { "type": "array", "items": { "type": "string" }, "description": "当前卡点" },
                    "decisions": { "type": "array", "items": { "type": "string" }, "description": "待决策点" },
                    "linkToCase": { "type": "boolean", "description": "默认 true" }
                },
                "required": ["name"]
            }
        }
    })
}

fn tool_update_person() -> Value {
    json!({
        "type": "function",
        "function": {
            "name": "update_person",
            "description": "更新已有人物画像。须 personId 或精确 name 定位。只改传入字段；新信息写入 howToWork/caresAbout/notes，勿抹掉无关字段。材料揭示新偏好/权力结构时应用 update。",
            "parameters": {
                "type": "object",
                "properties": {
                    "personId": { "type": "string" },
                    "name": { "type": "string", "description": "用于定位；改姓名用 newName" },
                    "newName": { "type": "string" },
                    "roleHint": { "type": "string" },
                    "howToWork": { "type": "string" },
                    "caresAbout": { "type": "string" },
                    "notes": { "type": "string", "description": "覆盖备注；可写材料新洞察" }
                }
            }
        }
    })
}

fn tool_update_project() -> Value {
    json!({
        "type": "function",
        "function": {
            "name": "update_project",
            "description": "更新项目上下文。须 projectId 或精确 name。可改 goal；risks/blockers/decisions 支持覆盖或 append（appendRisks/appendBlockers/appendDecisions）。材料出现新风险或卡点时应 update，供后续方案 caution 使用。",
            "parameters": {
                "type": "object",
                "properties": {
                    "projectId": { "type": "string" },
                    "name": { "type": "string" },
                    "newName": { "type": "string" },
                    "goal": { "type": "string" },
                    "risks": { "type": "array", "items": { "type": "string" } },
                    "blockers": { "type": "array", "items": { "type": "string" } },
                    "decisions": { "type": "array", "items": { "type": "string" } },
                    "appendRisks": { "type": "boolean", "description": "true=追加 risks，默认 false 覆盖" },
                    "appendBlockers": { "type": "boolean", "description": "true=追加 blockers" },
                    "appendDecisions": { "type": "boolean", "description": "true=追加 decisions" }
                }
            }
        }
    })
}

fn tool_link_person() -> Value {
    json!({
        "type": "function",
        "function": {
            "name": "link_person_to_case",
            "description": "把已有人物双向挂到 case。personId 或 name 二选一；caseId 默认真当前 case。",
            "parameters": {
                "type": "object",
                "properties": {
                    "personId": { "type": "string" },
                    "name": { "type": "string" },
                    "caseId": { "type": "string" }
                }
            }
        }
    })
}

fn tool_link_project() -> Value {
    json!({
        "type": "function",
        "function": {
            "name": "link_project_to_case",
            "description": "把已有项目双向挂到 case。",
            "parameters": {
                "type": "object",
                "properties": {
                    "projectId": { "type": "string" },
                    "name": { "type": "string" },
                    "caseId": { "type": "string" }
                }
            }
        }
    })
}

fn tool_unlink_person() -> Value {
    json!({
        "type": "function",
        "function": {
            "name": "unlink_person_from_case",
            "description": "解绑人物与 case（不删除人物本身）。",
            "parameters": {
                "type": "object",
                "properties": {
                    "personId": { "type": "string" },
                    "name": { "type": "string" },
                    "caseId": { "type": "string" }
                }
            }
        }
    })
}

fn tool_unlink_project() -> Value {
    json!({
        "type": "function",
        "function": {
            "name": "unlink_project_from_case",
            "description": "解绑项目与 case（不删除项目本身）。",
            "parameters": {
                "type": "object",
                "properties": {
                    "projectId": { "type": "string" },
                    "name": { "type": "string" },
                    "caseId": { "type": "string" }
                }
            }
        }
    })
}

fn tool_delete_person() -> Value {
    json!({
        "type": "function",
        "function": {
            "name": "delete_person",
            "description": "删除人物（危险）。必须 confirm=true。会清掉所有 case 上的引用。",
            "parameters": {
                "type": "object",
                "properties": {
                    "personId": { "type": "string" },
                    "name": { "type": "string" },
                    "confirm": { "type": "boolean", "description": "必须为 true 才执行" }
                },
                "required": ["confirm"]
            }
        }
    })
}

fn tool_delete_project() -> Value {
    json!({
        "type": "function",
        "function": {
            "name": "delete_project",
            "description": "删除项目（危险）。必须 confirm=true。",
            "parameters": {
                "type": "object",
                "properties": {
                    "projectId": { "type": "string" },
                    "name": { "type": "string" },
                    "confirm": { "type": "boolean" }
                },
                "required": ["confirm"]
            }
        }
    })
}

fn tool_set_case_notes() -> Value {
    json!({
        "type": "function",
        "function": {
            "name": "set_case_user_notes",
            "description": "写入/覆盖当前事情上的「用户判断/需求」笔记。",
            "parameters": {
                "type": "object",
                "properties": {
                    "caseId": { "type": "string" },
                    "notes": { "type": "string" }
                },
                "required": ["notes"]
            }
        }
    })
}

fn tool_set_case_goal() -> Value {
    json!({
        "type": "function",
        "function": {
            "name": "set_case_goal",
            "description": "设置当前事情目标（一句话）。",
            "parameters": {
                "type": "object",
                "properties": {
                    "caseId": { "type": "string" },
                    "goal": { "type": "string" }
                },
                "required": ["goal"]
            }
        }
    })
}

fn parse_args(arguments_json: &str) -> Value {
    serde_json::from_str(arguments_json.trim()).unwrap_or(json!({}))
}

fn s(v: &Value, keys: &[&str]) -> Option<String> {
    for k in keys {
        if let Some(x) = v.get(*k).and_then(|x| x.as_str()) {
            let t = x.trim();
            if !t.is_empty() {
                return Some(t.to_string());
            }
        }
    }
    None
}

fn b(v: &Value, keys: &[&str], default: bool) -> bool {
    for k in keys {
        if let Some(x) = v.get(*k).and_then(|x| x.as_bool()) {
            return x;
        }
    }
    default
}

fn str_vec(v: &Value, key: &str) -> Vec<String> {
    v.get(key)
        .and_then(|x| x.as_array())
        .map(|a| {
            a.iter()
                .filter_map(|x| x.as_str().map(|s| s.trim().to_string()))
                .filter(|s| !s.is_empty())
                .collect()
        })
        .unwrap_or_default()
}

fn clip(s: &str, n: usize) -> String {
    let t = s.trim();
    if t.chars().count() <= n {
        t.to_string()
    } else {
        format!("{}…", t.chars().take(n).collect::<String>())
    }
}

fn join_preview(items: &[String], max_items: usize, max_chars: usize) -> String {
    let joined = items
        .iter()
        .take(max_items)
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .collect::<Vec<_>>()
        .join("；");
    clip(&joined, max_chars)
}

fn contains_ci(hay: &str, needle: &str) -> bool {
    let n = needle.trim();
    if n.is_empty() {
        return true;
    }
    hay.to_lowercase().contains(&n.to_lowercase())
}

fn i_arg(v: &Value, keys: &[&str], default: i64) -> i64 {
    for k in keys {
        if let Some(n) = v.get(*k).and_then(|x| x.as_i64()) {
            return n;
        }
        if let Some(n) = v.get(*k).and_then(|x| x.as_f64()) {
            return n as i64;
        }
        if let Some(s) = v.get(*k).and_then(|x| x.as_str()) {
            if let Ok(n) = s.trim().parse::<i64>() {
                return n;
            }
        }
    }
    default
}

/// 合并列表：append=true 去重追加，否则覆盖（空输入不改）。
fn merge_str_list(current: &mut Vec<String>, incoming: Vec<String>, append: bool) {
    if incoming.is_empty() {
        return;
    }
    if append {
        for r in incoming {
            if !current.iter().any(|x| x == &r) {
                current.push(r);
            }
        }
    } else {
        *current = incoming;
    }
}

fn resolve_case_id(ctx: &ToolContext, args: &Value) -> Result<String, String> {
    if let Some(id) = s(args, &["caseId", "case_id"]) {
        return Ok(id);
    }
    ctx.case_id
        .clone()
        .ok_or_else(|| "缺少 caseId，且会话无当前 case".into())
}

fn find_person_id(args: &Value) -> Result<String, String> {
    if let Some(id) = s(args, &["personId", "person_id", "id"]) {
        // 校验存在
        services::get_person(&id)?;
        return Ok(id);
    }
    let name = s(args, &["name", "personName"]).ok_or("需要 personId 或 name")?;
    find_person_id_by_name(&name)
}

fn find_person_id_by_name(name: &str) -> Result<String, String> {
    let list = services::list_persons()?;
    list.into_iter()
        .find(|p| p.name == name)
        .map(|p| p.id)
        .ok_or_else(|| format!("未找到姓名精确匹配的人物：{name}。请先 list_persons。"))
}

fn find_project_id(args: &Value) -> Result<String, String> {
    if let Some(id) = s(args, &["projectId", "project_id", "id"]) {
        services::get_project(&id)?;
        return Ok(id);
    }
    let name = s(args, &["name", "projectName"]).ok_or("需要 projectId 或 name")?;
    let list = services::list_projects()?;
    list.into_iter()
        .find(|p| p.name == name)
        .map(|p| p.id)
        .ok_or_else(|| format!("未找到名称精确匹配的项目：{name}。请先 list_projects。"))
}

fn ok_result(name: &str, body: String, tag: &str) -> ToolExecResult {
    ToolExecResult {
        name: name.into(),
        ok: true,
        body,
        loaded_skills: vec![],
        note_tag: tag.into(),
    }
}

fn err_result(name: &str, err: String) -> ToolExecResult {
    ToolExecResult {
        name: name.into(),
        ok: false,
        body: format!("ERROR: {err}"),
        loaded_skills: vec![],
        note_tag: format!("{name}失败"),
    }
}

/// 统一分发：load_skills + 实体 tools
pub fn execute_tool(ctx: &ToolContext, name: &str, arguments_json: &str) -> ToolExecResult {
    let n = name.trim();
    // Skill tool
    if n == "load_skills" || n.contains("load_skill") {
        let (body, cards) = skills::execute_load_skills_tool(arguments_json);
        let tag = if cards.is_empty() {
            "load_skills空".into()
        } else {
            format!(
                "load_skills:{}",
                cards
                    .iter()
                    .map(|c| c.id)
                    .collect::<Vec<_>>()
                    .join("+")
            )
        };
        return ToolExecResult {
            name: "load_skills".into(),
            ok: true,
            body,
            loaded_skills: cards,
            note_tag: tag,
        };
    }

    let args = parse_args(arguments_json);
    let write_ops = [
        "create_person",
        "create_project",
        "update_person",
        "update_project",
        "link_person_to_case",
        "link_project_to_case",
        "unlink_person_from_case",
        "unlink_project_from_case",
        "delete_person",
        "delete_project",
        "upsert_person_relation",
        "delete_person_relation",
        "set_case_user_notes",
        "set_case_goal",
    ];
    if write_ops.contains(&n) && !ctx.allow_writes {
        return err_result(n, "当前任务不允许写实体（allow_writes=false）".into());
    }

    match n {
        "list_persons" => match services::list_persons() {
            Ok(list) => {
                let q = s(&args, &["query", "q", "keyword"]).unwrap_or_default();
                let filtered: Vec<_> = list
                    .iter()
                    .filter(|p| {
                        if q.is_empty() {
                            return true;
                        }
                        contains_ci(&p.name, &q)
                            || contains_ci(&p.role_hint, &q)
                            || contains_ci(&p.how_to_work, &q)
                            || contains_ci(&p.cares_about, &q)
                            || contains_ci(&p.notes, &q)
                    })
                    .collect();
                let lines: Vec<String> = filtered
                    .iter()
                    .map(|p| {
                        format!(
                            "- id={} | {} | 角色:{} | 合作:{} | 关心:{} | 备注:{} | 关联事情:{}",
                            p.id,
                            p.name,
                            if p.role_hint.is_empty() {
                                "—"
                            } else {
                                p.role_hint.as_str()
                            },
                            clip(&p.how_to_work, 48),
                            clip(&p.cares_about, 36),
                            clip(&p.notes, 48),
                            p.case_ids.len()
                        )
                    })
                    .collect();
                ok_result(
                    n,
                    if lines.is_empty() {
                        if q.is_empty() {
                            "（暂无人物）".into()
                        } else {
                            format!("（query={q:?} 无匹配人物；可 create_person 新建）")
                        }
                    } else {
                        format!(
                            "人物列表（匹配{}/共{}）:\n{}",
                            filtered.len(),
                            list.len(),
                            lines.join("\n")
                        )
                    },
                    "list_persons",
                )
            }
            Err(e) => err_result(n, e),
        },
        "list_projects" => match services::list_projects() {
            Ok(list) => {
                let q = s(&args, &["query", "q", "keyword"]).unwrap_or_default();
                let filtered: Vec<_> = list
                    .iter()
                    .filter(|p| {
                        if q.is_empty() {
                            return true;
                        }
                        contains_ci(&p.name, &q)
                            || contains_ci(&p.goal_one_liner, &q)
                            || p.risks.iter().any(|r| contains_ci(r, &q))
                            || p.blockers.iter().any(|r| contains_ci(r, &q))
                            || p.decisions.iter().any(|r| contains_ci(r, &q))
                    })
                    .collect();
                let lines: Vec<String> = filtered
                    .iter()
                    .map(|p| {
                        format!(
                            "- id={} | {} | 目标:{} | 风险:[{}] | 卡点:[{}] | 决策:[{}] | 关联事情:{}",
                            p.id,
                            p.name,
                            clip(&p.goal_one_liner, 48),
                            join_preview(&p.risks, 3, 60),
                            join_preview(&p.blockers, 3, 60),
                            join_preview(&p.decisions, 3, 48),
                            p.case_ids.len()
                        )
                    })
                    .collect();
                ok_result(
                    n,
                    if lines.is_empty() {
                        if q.is_empty() {
                            "（暂无项目）".into()
                        } else {
                            format!("（query={q:?} 无匹配项目；可 create_project 新建）")
                        }
                    } else {
                        format!(
                            "项目列表（匹配{}/共{}）:\n{}",
                            filtered.len(),
                            list.len(),
                            lines.join("\n")
                        )
                    },
                    "list_projects",
                )
            }
            Err(e) => err_result(n, e),
        },
        "list_cases" => match services::list_cases() {
            Ok(list) => {
                let q = s(&args, &["query", "q", "keyword"]).unwrap_or_default();
                let status_f = s(&args, &["status"]).unwrap_or_default();
                let limit = i_arg(&args, &["limit"], 20).clamp(1, 40) as usize;
                let mut filtered: Vec<_> = list
                    .iter()
                    .filter(|c| {
                        if !status_f.is_empty()
                            && !c.status.as_str().eq_ignore_ascii_case(status_f.trim())
                        {
                            return false;
                        }
                        if q.is_empty() {
                            return true;
                        }
                        contains_ci(&c.title, &q)
                            || contains_ci(&c.goal, &q)
                            || contains_ci(&c.input, &q)
                            || contains_ci(&c.user_notes, &q)
                    })
                    .collect();
                filtered.sort_by(|a, b| b.updated_at.cmp(&a.updated_at));
                let total_match = filtered.len();
                filtered.truncate(limit);
                let lines: Vec<String> = filtered
                    .iter()
                    .map(|c| {
                        format!(
                            "- id={} | {} | status={} | 目标:{} | 人物:{} 项目:{} | 更新:{}",
                            c.id,
                            clip(&c.title, 40),
                            c.status.as_str(),
                            clip(&c.goal, 36),
                            c.person_ids.len(),
                            c.project_ids.len(),
                            clip(&c.updated_at, 19)
                        )
                    })
                    .collect();
                ok_result(
                    n,
                    if lines.is_empty() {
                        "（无匹配事情）".into()
                    } else {
                        format!(
                            "事情列表（显示{}/匹配{}，全库{}）:\n{}",
                            lines.len(),
                            total_match,
                            list.len(),
                            lines.join("\n")
                        )
                    },
                    "list_cases",
                )
            }
            Err(e) => err_result(n, e),
        },
        "get_person" => match find_person_id(&args).and_then(|id| services::get_person_detail(&id)) {
            Ok(d) => {
                let p = &d.person;
                let cases: Vec<String> = d
                    .related_cases
                    .iter()
                    .take(8)
                    .map(|c| {
                        format!(
                            "· {} | id={} | {} | 目标:{}",
                            c.title,
                            c.id,
                            c.status.as_str(),
                            clip(&c.goal, 48)
                        )
                    })
                    .collect();
                let rels: Vec<String> = d
                    .relations
                    .iter()
                    .take(10)
                    .map(|v| {
                        let note = if v.relation.note.is_empty() {
                            String::new()
                        } else {
                            format!(" ({})", clip(&v.relation.note, 40))
                        };
                        format!(
                            "· {} → {} : {}{}",
                            v.from_name, v.to_name, v.relation.kind, note
                        )
                    })
                    .collect();
                let recent: Vec<String> = p
                    .candidate_updates
                    .iter()
                    .rev()
                    .take(4)
                    .cloned()
                    .collect();
                ok_result(
                    n,
                    format!(
                        "人物完整画像\nid={}\n姓名={}\n角色={}\n怎么合作={}\n关心什么={}\n备注={}\n近况更新:\n{}\n关联事情({}):\n{}\n关系边({}):\n{}",
                        p.id,
                        p.name,
                        p.role_hint,
                        p.how_to_work,
                        p.cares_about,
                        p.notes,
                        if recent.is_empty() {
                            "（无）".into()
                        } else {
                            recent
                                .iter()
                                .map(|x| format!("· {x}"))
                                .collect::<Vec<_>>()
                                .join("\n")
                        },
                        cases.len(),
                        if cases.is_empty() {
                            "（无）".into()
                        } else {
                            cases.join("\n")
                        },
                        rels.len(),
                        if rels.is_empty() {
                            "（无）".into()
                        } else {
                            rels.join("\n")
                        }
                    ),
                    "get_person",
                )
            }
            Err(e) => err_result(n, e),
        },
        "get_project" => {
            match find_project_id(&args).and_then(|id| services::get_project_detail(&id)) {
                Ok(d) => {
                    let p = &d.project;
                    let cases: Vec<String> = d
                        .related_cases
                        .iter()
                        .take(8)
                        .map(|c| {
                            format!(
                                "· {} | id={} | {} | 目标:{}",
                                c.title,
                                c.id,
                                c.status.as_str(),
                                clip(&c.goal, 48)
                            )
                        })
                        .collect();
                    let fmt_list = |items: &[String]| -> String {
                        if items.is_empty() {
                            "（无）".into()
                        } else {
                            items
                                .iter()
                                .map(|x| format!("· {x}"))
                                .collect::<Vec<_>>()
                                .join("\n")
                        }
                    };
                    ok_result(
                        n,
                        format!(
                            "项目完整上下文\nid={}\n名称={}\n目标={}\n风险:\n{}\n卡点:\n{}\n待决策:\n{}\n进展：开放中{} / 已结束{}\n关联事情:\n{}",
                            p.id,
                            p.name,
                            p.goal_one_liner,
                            fmt_list(&p.risks),
                            fmt_list(&p.blockers),
                            fmt_list(&p.decisions),
                            d.open_count,
                            d.resolved_count,
                            if cases.is_empty() {
                                "（无）".into()
                            } else {
                                cases.join("\n")
                            }
                        ),
                        "get_project",
                    )
                }
                Err(e) => err_result(n, e),
            }
        }
        "get_case_context" => match resolve_case_id(ctx, &args).and_then(|id| services::get_case(&id))
        {
            Ok(c) => {
                let facts: Vec<String> = c
                    .facts
                    .iter()
                    .take(12)
                    .map(|f| format!("· [{}] {}", f.status, clip(&f.text, 120)))
                    .collect();
                let persons = services::list_persons().unwrap_or_default();
                let projects = services::list_projects().unwrap_or_default();
                let person_lines: Vec<String> = c
                    .person_ids
                    .iter()
                    .map(|id| {
                        persons
                            .iter()
                            .find(|p| &p.id == id)
                            .map(|p| {
                                format!(
                                    "· {} (id={}) 角色:{} 合作:{}",
                                    p.name,
                                    p.id,
                                    clip(&p.role_hint, 24),
                                    clip(&p.how_to_work, 36)
                                )
                            })
                            .unwrap_or_else(|| format!("· id={id}（档案缺失）"))
                    })
                    .collect();
                let project_lines: Vec<String> = c
                    .project_ids
                    .iter()
                    .map(|id| {
                        projects
                            .iter()
                            .find(|p| &p.id == id)
                            .map(|p| {
                                format!(
                                    "· {} (id={}) 目标:{} 卡点:[{}]",
                                    p.name,
                                    p.id,
                                    clip(&p.goal_one_liner, 40),
                                    join_preview(&p.blockers, 2, 40)
                                )
                            })
                            .unwrap_or_else(|| format!("· id={id}（档案缺失）"))
                    })
                    .collect();
                let mat_lines: Vec<String> = c
                    .materials
                    .iter()
                    .take(6)
                    .map(|m| {
                        let body = m.parsed.as_deref().unwrap_or(m.raw.as_str());
                        format!("· [{}] {}", m.kind, clip(body, 80))
                    })
                    .collect();
                ok_result(
                    n,
                    format!(
                        "事情完整上下文\nid={}\ntitle={}\nstatus={}\ngoal={}\nuserNotes={}\nideaId={:?}\n已挂人物:\n{}\n已挂项目:\n{}\n判断={}\n话术截断={}\n事实:\n{}\ninput:\n{}\n材料({}):\n{}",
                        c.id,
                        c.title,
                        c.status.as_str(),
                        c.goal,
                        c.user_notes,
                        c.idea_id,
                        if person_lines.is_empty() {
                            "（无）".into()
                        } else {
                            person_lines.join("\n")
                        },
                        if project_lines.is_empty() {
                            "（无）".into()
                        } else {
                            project_lines.join("\n")
                        },
                        clip(&c.advice.judge, 220),
                        clip(&c.advice.speech, 180),
                        if facts.is_empty() {
                            "（无）".into()
                        } else {
                            facts.join("\n")
                        },
                        clip(&c.input, 600),
                        c.materials.len(),
                        if mat_lines.is_empty() {
                            "（无）".into()
                        } else {
                            mat_lines.join("\n")
                        }
                    ),
                    "get_case",
                )
            }
            Err(e) => err_result(n, e),
        },
        "create_person" => {
            let name = match s(&args, &["name"]) {
                Some(n) => n,
                None => return err_result(n, "name 必填".into()),
            };
            let role = s(&args, &["roleHint", "role_hint"]).unwrap_or_default();
            let how = s(&args, &["howToWork", "how_to_work"]).unwrap_or_default();
            let cares = s(&args, &["caresAbout", "cares_about"]).unwrap_or_default();
            let notes = s(&args, &["notes"]).unwrap_or_default();
            match services::create_person_manual(
                name,
                role.clone(),
                how.clone(),
                cares.clone(),
                notes.clone(),
            ) {
                Ok(p) => {
                    let link = b(&args, &["linkToCase", "link_to_case"], true);
                    let mut extra = String::new();
                    if link {
                        if let Ok(cid) = resolve_case_id(ctx, &args) {
                            match services::link_person_to_case(&cid, &p.id) {
                                Ok(_) => extra = format!("；已挂到 case {cid}"),
                                Err(e) => extra = format!("；挂接失败: {e}"),
                            }
                        }
                    }
                    let thin =
                        role.is_empty() && how.is_empty() && cares.is_empty() && notes.is_empty();
                    let hint = if thin {
                        "；提示：画像较空，建议补 roleHint/howToWork/caresAbout/notes"
                    } else {
                        ""
                    };
                    ok_result(
                        n,
                        format!(
                            "OK 已创建人物 id={} name={} 角色={} 合作={} 关心={}{extra}{hint}",
                            p.id,
                            p.name,
                            clip(&p.role_hint, 24),
                            clip(&p.how_to_work, 36),
                            clip(&p.cares_about, 36)
                        ),
                        "create_person",
                    )
                }
                Err(e) => err_result(n, e),
            }
        }
        "create_project" => {
            let name = match s(&args, &["name"]) {
                Some(n) => n,
                None => return err_result(n, "name 必填".into()),
            };
            let goal = s(&args, &["goal", "goalOneLiner", "goal_one_liner"]).unwrap_or_default();
            let risks = str_vec(&args, "risks");
            let blockers = str_vec(&args, "blockers");
            let decisions = str_vec(&args, "decisions");
            match services::create_project_manual(
                name,
                goal.clone(),
                risks.clone(),
                blockers.clone(),
                decisions.clone(),
            ) {
                Ok(p) => {
                    let link = b(&args, &["linkToCase", "link_to_case"], true);
                    let mut extra = String::new();
                    if link {
                        if let Ok(cid) = resolve_case_id(ctx, &args) {
                            match services::link_project_to_case(&cid, &p.id) {
                                Ok(_) => extra = format!("；已挂到 case {cid}"),
                                Err(e) => extra = format!("；挂接失败: {e}"),
                            }
                        }
                    }
                    let thin = goal.is_empty()
                        && risks.is_empty()
                        && blockers.is_empty()
                        && decisions.is_empty();
                    let hint = if thin {
                        "；提示：项目上下文较空，建议补 goal/risks/blockers/decisions"
                    } else {
                        ""
                    };
                    ok_result(
                        n,
                        format!(
                            "OK 已创建项目 id={} name={} 目标={} 风险{}条 卡点{}条 决策{}条{extra}{hint}",
                            p.id,
                            p.name,
                            clip(&p.goal_one_liner, 40),
                            p.risks.len(),
                            p.blockers.len(),
                            p.decisions.len()
                        ),
                        "create_project",
                    )
                }
                Err(e) => err_result(n, e),
            }
        }
        "update_person" => match find_person_id(&args) {
            Ok(id) => match services::get_person(&id) {
                Ok(mut p) => {
                    if let Some(nn) = s(&args, &["newName", "new_name"]) {
                        p.name = nn;
                    }
                    if let Some(v) = s(&args, &["roleHint", "role_hint"]) {
                        p.role_hint = v;
                    }
                    if let Some(v) = s(&args, &["howToWork", "how_to_work"]) {
                        p.how_to_work = v;
                    }
                    if let Some(v) = s(&args, &["caresAbout", "cares_about"]) {
                        p.cares_about = v;
                    }
                    if let Some(v) = s(&args, &["notes"]) {
                        p.notes = v;
                    }
                    p.updated_at = services::now_iso();
                    match services::upsert_person(p) {
                        Ok(p) => ok_result(
                            n,
                            format!(
                                "OK 已更新人物 id={} name={} 角色={} 合作={} 关心={}",
                                p.id,
                                p.name,
                                clip(&p.role_hint, 24),
                                clip(&p.how_to_work, 36),
                                clip(&p.cares_about, 36)
                            ),
                            "update_person",
                        ),
                        Err(e) => err_result(n, e),
                    }
                }
                Err(e) => err_result(n, e),
            },
            Err(e) => err_result(n, e),
        },
        "update_project" => match find_project_id(&args) {
            Ok(id) => match services::get_project(&id) {
                Ok(mut p) => {
                    if let Some(nn) = s(&args, &["newName", "new_name"]) {
                        p.name = nn;
                    }
                    if let Some(v) = s(&args, &["goal", "goalOneLiner", "goal_one_liner"]) {
                        p.goal_one_liner = v;
                    }
                    merge_str_list(
                        &mut p.risks,
                        str_vec(&args, "risks"),
                        b(&args, &["appendRisks", "append_risks"], false),
                    );
                    merge_str_list(
                        &mut p.blockers,
                        str_vec(&args, "blockers"),
                        b(&args, &["appendBlockers", "append_blockers"], false),
                    );
                    merge_str_list(
                        &mut p.decisions,
                        str_vec(&args, "decisions"),
                        b(&args, &["appendDecisions", "append_decisions"], false),
                    );
                    p.updated_at = services::now_iso();
                    match services::upsert_project(p) {
                        Ok(p) => ok_result(
                            n,
                            format!(
                                "OK 已更新项目 id={} name={} 目标={} 风险{}条 卡点{}条 决策{}条",
                                p.id,
                                p.name,
                                clip(&p.goal_one_liner, 40),
                                p.risks.len(),
                                p.blockers.len(),
                                p.decisions.len()
                            ),
                            "update_project",
                        ),
                        Err(e) => err_result(n, e),
                    }
                }
                Err(e) => err_result(n, e),
            },
            Err(e) => err_result(n, e),
        },
        "link_person_to_case" => match (resolve_case_id(ctx, &args), find_person_id(&args)) {
            (Ok(cid), Ok(pid)) => match services::link_person_to_case(&cid, &pid) {
                Ok(c) => ok_result(
                    n,
                    format!("OK 已挂人物 {pid} → case {} personIds={:?}", c.id, c.person_ids),
                    "link_person",
                ),
                Err(e) => err_result(n, e),
            },
            (Err(e), _) | (_, Err(e)) => err_result(n, e),
        },
        "link_project_to_case" => match (resolve_case_id(ctx, &args), find_project_id(&args)) {
            (Ok(cid), Ok(pid)) => match services::link_project_to_case(&cid, &pid) {
                Ok(c) => ok_result(
                    n,
                    format!(
                        "OK 已挂项目 {pid} → case {} projectIds={:?}",
                        c.id, c.project_ids
                    ),
                    "link_project",
                ),
                Err(e) => err_result(n, e),
            },
            (Err(e), _) | (_, Err(e)) => err_result(n, e),
        },
        "unlink_person_from_case" => match (resolve_case_id(ctx, &args), find_person_id(&args)) {
            (Ok(cid), Ok(pid)) => match services::unlink_person_from_case(&cid, &pid) {
                Ok(c) => ok_result(
                    n,
                    format!("OK 已解绑人物 {pid} ← case {} personIds={:?}", c.id, c.person_ids),
                    "unlink_person",
                ),
                Err(e) => err_result(n, e),
            },
            (Err(e), _) | (_, Err(e)) => err_result(n, e),
        },
        "unlink_project_from_case" => match (resolve_case_id(ctx, &args), find_project_id(&args)) {
            (Ok(cid), Ok(pid)) => match services::unlink_project_from_case(&cid, &pid) {
                Ok(c) => ok_result(
                    n,
                    format!(
                        "OK 已解绑项目 {pid} ← case {} projectIds={:?}",
                        c.id, c.project_ids
                    ),
                    "unlink_project",
                ),
                Err(e) => err_result(n, e),
            },
            (Err(e), _) | (_, Err(e)) => err_result(n, e),
        },
        "delete_person" => {
            if !b(&args, &["confirm"], false) {
                return err_result(n, "删除必须 confirm=true".into());
            }
            match find_person_id(&args) {
                Ok(id) => match services::delete_person(&id) {
                    Ok(()) => ok_result(n, format!("OK 已删除人物 {id}"), "delete_person"),
                    Err(e) => err_result(n, e),
                },
                Err(e) => err_result(n, e),
            }
        }
        "delete_project" => {
            if !b(&args, &["confirm"], false) {
                return err_result(n, "删除必须 confirm=true".into());
            }
            match find_project_id(&args) {
                Ok(id) => match services::delete_project(&id) {
                    Ok(()) => ok_result(n, format!("OK 已删除项目 {id}"), "delete_project"),
                    Err(e) => err_result(n, e),
                },
                Err(e) => err_result(n, e),
            }
        }
        "list_person_relations" => {
            let pid = s(&args, &["personId", "person_id"]);
            match services::list_person_relations(pid.as_deref()) {
                Ok(list) => {
                    let lines: Vec<String> = list
                        .iter()
                        .map(|v| {
                            format!(
                                "- id={} | {} → {} | {} | {}",
                                v.relation.id,
                                v.from_name,
                                v.to_name,
                                v.relation.kind,
                                v.relation.note.chars().take(40).collect::<String>()
                            )
                        })
                        .collect();
                    ok_result(
                        n,
                        if lines.is_empty() {
                            "（暂无人物关系）".into()
                        } else {
                            format!("人物关系（{}）:\n{}", list.len(), lines.join("\n"))
                        },
                        "list_person_relations",
                    )
                }
                Err(e) => err_result(n, e),
            }
        }
        "upsert_person_relation" => {
            let from = match s(&args, &["fromPersonId", "from_person_id", "fromId"]) {
                Some(id) => id,
                None => match s(&args, &["fromName", "from_name"]) {
                    Some(name) => match find_person_id_by_name(&name) {
                        Ok(id) => id,
                        Err(e) => return err_result(n, e),
                    },
                    None => return err_result(n, "fromPersonId 或 fromName 必填".into()),
                },
            };
            let to = match s(&args, &["toPersonId", "to_person_id", "toId"]) {
                Some(id) => id,
                None => match s(&args, &["toName", "to_name"]) {
                    Some(name) => match find_person_id_by_name(&name) {
                        Ok(id) => id,
                        Err(e) => return err_result(n, e),
                    },
                    None => return err_result(n, "toPersonId 或 toName 必填".into()),
                },
            };
            let kind = s(&args, &["kind", "relation", "type"]).unwrap_or_else(|| "相关".into());
            let note = s(&args, &["note", "notes"]).unwrap_or_default();
            match services::upsert_person_relation(from, to, kind, note) {
                Ok(v) => ok_result(
                    n,
                    format!(
                        "OK 关系 {} → {}：{} id={}",
                        v.from_name, v.to_name, v.relation.kind, v.relation.id
                    ),
                    "upsert_person_relation",
                ),
                Err(e) => err_result(n, e),
            }
        }
        "delete_person_relation" => {
            let rid = match s(&args, &["relationId", "relation_id", "id"]) {
                Some(id) => id,
                None => return err_result(n, "relationId 必填".into()),
            };
            match services::delete_person_relation(&rid) {
                Ok(()) => ok_result(n, format!("OK 已删除关系 {rid}"), "delete_person_relation"),
                Err(e) => err_result(n, e),
            }
        }
        "set_case_user_notes" => {
            let notes = match s(&args, &["notes", "userNotes", "user_notes"]) {
                Some(n) => n,
                None => return err_result(n, "notes 必填".into()),
            };
            match resolve_case_id(ctx, &args)
                .and_then(|cid| services::set_case_user_notes(&cid, notes))
            {
                Ok(c) => ok_result(
                    n,
                    format!("OK 已更新 case {} userNotes 长度={}", c.id, c.user_notes.len()),
                    "set_notes",
                ),
                Err(e) => err_result(n, e),
            }
        }
        "set_case_goal" => {
            let goal = match s(&args, &["goal"]) {
                Some(g) => g,
                None => return err_result(n, "goal 必填".into()),
            };
            match resolve_case_id(ctx, &args).and_then(|cid| services::set_case_goal(&cid, goal)) {
                Ok(c) => ok_result(n, format!("OK 已设置 goal={}", c.goal), "set_goal"),
                Err(e) => err_result(n, e),
            }
        }
        other => err_result(other, format!("未知 tool: {other}")),
    }
}

/// 从模型 content 解析伪 tool 调用（无原生 function call 时）
/// 支持：{"tool":"create_person","arguments":{...}} 或 {"tool_calls":[{name,arguments}]}
pub fn parse_pseudo_tool_calls(content: &str) -> Vec<(String, String)> {
    let t = content.trim();
    let Some(start) = t.find('{') else {
        return vec![];
    };
    let Some(end) = t.rfind('}') else {
        return vec![];
    };
    let blob = &t[start..=end];
    let Ok(v) = serde_json::from_str::<Value>(blob) else {
        return vec![];
    };
    let mut out = Vec::new();
    if let Some(arr) = v.get("tool_calls").and_then(|x| x.as_array()) {
        for item in arr {
            let name = item
                .get("name")
                .or_else(|| item.pointer("/function/name"))
                .and_then(|x| x.as_str())
                .unwrap_or("")
                .to_string();
            let args = if let Some(s) = item
                .get("arguments")
                .or_else(|| item.pointer("/function/arguments"))
                .and_then(|x| x.as_str())
            {
                s.to_string()
            } else if let Some(obj) = item.get("arguments") {
                obj.to_string()
            } else {
                "{}".into()
            };
            if !name.is_empty() {
                out.push((name, args));
            }
        }
    } else if let Some(name) = v.get("tool").and_then(|x| x.as_str()) {
        let args = v
            .get("arguments")
            .map(|a| {
                if a.is_string() {
                    a.as_str().unwrap_or("{}").to_string()
                } else {
                    a.to_string()
                }
            })
            .unwrap_or_else(|| "{}".into());
        out.push((name.to_string(), args));
    }
    out
}

/// Prompt：实体 tool 使用协议（成功率）
pub fn entity_tool_protocol_prompt() -> &'static str {
    r#"【实体与关系 Tool 协议 · 必须遵守】
可用 tools 除 load_skills 外还包括：
读：list_persons / list_projects / list_cases / get_person / get_project / get_case_context / list_person_relations
写：create_person / create_project / update_person / update_project
挂接事情：link_person_to_case / link_project_to_case / unlink_*
人物关系图：upsert_person_relation（有向 from→to 的 kind，如汇报）/ delete_person_relation
危险：delete_person / delete_project（必须 confirm=true）
笔记：set_case_user_notes / set_case_goal

成功率规则：
1. 写之前先 list（可用 query 关键词过滤）或 get；禁止编造 personId/projectId。
2. 姓名/项目名定位时必须与 list 结果精确一致。
3. link/unlink 的 caseId 默认真当前 case；不确定时先 get_case_context。
4. 同一轮可多次 tool call；先 load_skills，再按需改实体。
5. delete 仅当用户明确要求清理时使用，且 confirm 必须为 true。
6. 全部 tool 完成后，最后一轮只输出业务 JSON（拆局/方案），不要夹杂解释。
7. 若运行环境无 function call，可输出：
   {"tool":"create_person","arguments":{"name":"张三","roleHint":"老板","howToWork":"要结论","caresAbout":"风险可控","notes":"材料里催排期","linkToCase":true}}
   或 {"tool_calls":[{"name":"load_skills","arguments":{"skill_ids":["1.2"]}}]}

画像与项目上下文质量（极重要）：
8. 材料出现人名：list_persons(query=姓名) 查重 → 已有则 update_person 补画像；没有则 create_person。
9. create/update 人物时尽量写全：roleHint（角色）、howToWork（怎么合作）、caresAbout（关心什么）、notes（从材料提炼的要点）。禁止只写姓名的空壳档案。
10. 材料出现项目名/交付/排期：list_projects(query=) 查重 → create 或 update。
11. create/update 项目时写清 goal（一句话目标）、risks、blockers（当前卡点）、decisions（待决策）。新风险/卡点优先用 appendRisks/appendBlockers/appendDecisions=true 追加，避免覆盖历史。
12. 写话术/方案前：对本案相关人物 get_person、相关项目 get_project；把「怎么合作」「卡点」「待决策」写进 caution 与话术语气。
13. list_cases(status/query) 用于查历史事情、避免重复开局；需要全文时 get_case_context。"#
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::services::{
        create_manual_case, create_person_manual, get_case, get_person, list_persons, list_projects,
    };
    use crate::store::test_env::with_temp_data_dir;

    fn with_temp_env<F: FnOnce()>(f: F) {
        with_temp_data_dir(f);
    }

    #[test]
    fn tool_defs_include_entity_ops() {
        let defs = all_tool_defs();
        let s = defs.to_string();
        for name in [
            "load_skills",
            "list_persons",
            "list_projects",
            "list_cases",
            "list_person_relations",
            "upsert_person_relation",
            "create_person",
            "create_project",
            "update_project",
            "link_person_to_case",
            "delete_person",
            "set_case_goal",
            "appendDecisions",
            "appendBlockers",
        ] {
            assert!(s.contains(name), "missing tool {name}");
        }
        let protocol = entity_tool_protocol_prompt();
        assert!(protocol.contains("list_cases"));
        assert!(protocol.contains("howToWork") || protocol.contains("画像"));
    }

    #[test]
    fn tool_create_link_unlink_delete_roundtrip() {
        with_temp_env(|| {
            let c = create_manual_case(
                "tool测".into(),
                "目标".into(),
                "判断".into(),
                "张伟催项目".into(),
            )
            .unwrap();
            let ctx = ToolContext {
                case_id: Some(c.id.clone()),
                allow_writes: true,
            };

            let r = execute_tool(
                &ctx,
                "create_person",
                r#"{"name":"张伟","roleHint":"同事","linkToCase":true}"#,
            );
            assert!(r.ok, "{}", r.body);
            assert!(r.body.contains("OK"));

            let persons = list_persons().unwrap();
            assert!(persons.iter().any(|p| p.name == "张伟"));
            let c2 = get_case(&c.id).unwrap();
            assert!(!c2.person_ids.is_empty());

            let r2 = execute_tool(
                &ctx,
                "create_project",
                r#"{"name":"凤凰","goal":"交付","risks":["延期"],"linkToCase":true}"#,
            );
            assert!(r2.ok, "{}", r2.body);
            let c3 = get_case(&c.id).unwrap();
            assert!(!c3.project_ids.is_empty());

            let pid = list_persons().unwrap().into_iter().find(|p| p.name == "张伟").unwrap().id;
            let r3 = execute_tool(
                &ctx,
                "unlink_person_from_case",
                &format!(r#"{{"personId":"{pid}"}}"#),
            );
            assert!(r3.ok, "{}", r3.body);
            assert!(!get_case(&c.id).unwrap().person_ids.contains(&pid));

            let r4 = execute_tool(
                &ctx,
                "delete_person",
                &format!(r#"{{"personId":"{pid}","confirm":true}}"#),
            );
            assert!(r4.ok, "{}", r4.body);
            assert!(get_person(&pid).is_err());

            // delete without confirm fails
            let proj = list_projects().unwrap()[0].id.clone();
            let r5 = execute_tool(
                &ctx,
                "delete_project",
                &format!(r#"{{"projectId":"{proj}"}}"#),
            );
            assert!(!r5.ok);
            assert!(r5.body.contains("confirm"));
        });
    }

    #[test]
    fn pseudo_tool_parse_and_dispatch() {
        with_temp_env(|| {
            let c = create_manual_case("x".into(), "g".into(), "".into(), "i".into()).unwrap();
            let ctx = ToolContext {
                case_id: Some(c.id),
                allow_writes: true,
            };
            let content = r#"先建人：{"tool":"create_person","arguments":{"name":"李四","roleHint":"老板","linkToCase":true}}"#;
            let calls = parse_pseudo_tool_calls(content);
            assert_eq!(calls.len(), 1);
            assert_eq!(calls[0].0, "create_person");
            let r = execute_tool(&ctx, &calls[0].0, &calls[0].1);
            assert!(r.ok, "{}", r.body);
            assert!(list_persons().unwrap().iter().any(|p| p.name == "李四"));
        });
    }

    #[test]
    fn writes_blocked_when_not_allowed() {
        with_temp_env(|| {
            let ctx = ToolContext {
                case_id: None,
                allow_writes: false,
            };
            let r = execute_tool(&ctx, "create_person", r#"{"name":"X"}"#);
            assert!(!r.ok);
        });
    }

    #[test]
    fn person_relation_tools_crud_and_deny() {
        with_temp_env(|| {
            let a = create_person_manual("甲".into(), "A".into(), "".into(), "".into(), "".into())
                .unwrap();
            let b = create_person_manual("乙".into(), "B".into(), "".into(), "".into(), "".into())
                .unwrap();
            let ctx = ToolContext {
                case_id: None,
                allow_writes: true,
            };
            let r = execute_tool(
                &ctx,
                "upsert_person_relation",
                &format!(
                    r#"{{"fromPersonId":"{}","toPersonId":"{}","kind":"汇报","note":"test"}}"#,
                    a.id, b.id
                ),
            );
            assert!(r.ok, "{}", r.body);
            let list = execute_tool(&ctx, "list_person_relations", "{}");
            assert!(list.ok && list.body.contains("汇报"), "{}", list.body);
            let denied = ToolContext {
                case_id: None,
                allow_writes: false,
            };
            let bad = execute_tool(
                &denied,
                "upsert_person_relation",
                &format!(
                    r#"{{"fromPersonId":"{}","toPersonId":"{}","kind":"平级"}}"#,
                    a.id, b.id
                ),
            );
            assert!(!bad.ok);
            let rid = services::list_person_relations(None).unwrap()[0].relation.id.clone();
            let del = execute_tool(
                &ctx,
                "delete_person_relation",
                &format!(r#"{{"relationId":"{rid}"}}"#),
            );
            assert!(del.ok, "{}", del.body);
        });
    }

    #[test]
    fn list_query_and_list_cases_and_project_decisions() {
        with_temp_env(|| {
            let c = create_manual_case(
                "催排期".into(),
                "本周锁定范围".into(),
                "用户判断".into(),
                "老板催凤凰交付".into(),
            )
            .unwrap();
            let ctx = ToolContext {
                case_id: Some(c.id.clone()),
                allow_writes: true,
            };

            let r = execute_tool(
                &ctx,
                "create_person",
                r#"{"name":"赵总","roleHint":"老板","howToWork":"要结论","caresAbout":"按时上线","notes":"催排期","linkToCase":true}"#,
            );
            assert!(r.ok, "{}", r.body);
            assert!(!r.body.contains("画像较空"), "{}", r.body);

            let r2 = execute_tool(
                &ctx,
                "create_project",
                r#"{"name":"凤凰","goal":"Q3交付","risks":["延期"],"blockers":["需求未锁"],"decisions":["是否砍 scope"],"linkToCase":true}"#,
            );
            assert!(r2.ok && r2.body.contains("决策1条"), "{}", r2.body);

            let lp = execute_tool(&ctx, "list_persons", r#"{"query":"赵"}"#);
            assert!(lp.ok && lp.body.contains("赵总"), "{}", lp.body);
            let lp_miss = execute_tool(&ctx, "list_persons", r#"{"query":"不存在的人"}"#);
            assert!(lp_miss.ok && lp_miss.body.contains("无匹配"), "{}", lp_miss.body);

            let lj = execute_tool(&ctx, "list_projects", r#"{"query":"需求未锁"}"#);
            assert!(lj.ok && lj.body.contains("凤凰"), "{}", lj.body);

            let lc = execute_tool(&ctx, "list_cases", r#"{"query":"排期","limit":10}"#);
            assert!(lc.ok && lc.body.contains(&c.id), "{}", lc.body);

            let gcc = execute_tool(&ctx, "get_case_context", "{}");
            assert!(gcc.ok && gcc.body.contains("赵总") && gcc.body.contains("凤凰"), "{}", gcc.body);

            let proj = list_projects().unwrap().into_iter().find(|p| p.name == "凤凰").unwrap();
            let up = execute_tool(
                &ctx,
                "update_project",
                &format!(
                    r#"{{"projectId":"{}","appendBlockers":true,"blockers":["依赖法务"],"appendDecisions":true,"decisions":["是否加资源"]}}"#,
                    proj.id
                ),
            );
            assert!(up.ok, "{}", up.body);
            let detail = execute_tool(
                &ctx,
                "get_project",
                &format!(r#"{{"projectId":"{}"}}"#, proj.id),
            );
            assert!(
                detail.ok
                    && detail.body.contains("需求未锁")
                    && detail.body.contains("依赖法务")
                    && detail.body.contains("是否砍 scope")
                    && detail.body.contains("是否加资源"),
                "{}",
                detail.body
            );
        });
    }
}
