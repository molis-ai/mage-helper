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
            "description": "列出本地已有人物（id/姓名/角色/合作方式摘要）。改实体前先 list/get，禁止编造 id。",
            "parameters": { "type": "object", "properties": {}, "additionalProperties": false }
        }
    })
}

fn tool_list_projects() -> Value {
    json!({
        "type": "function",
        "function": {
            "name": "list_projects",
            "description": "列出本地已有项目（id/名称/目标/风险数）。改项目前先 list/get。",
            "parameters": { "type": "object", "properties": {}, "additionalProperties": false }
        }
    })
}

fn tool_get_person() -> Value {
    json!({
        "type": "function",
        "function": {
            "name": "get_person",
            "description": "按 id 或精确姓名读取人物详情与关联 case 摘要。",
            "parameters": {
                "type": "object",
                "properties": {
                    "personId": { "type": "string", "description": "人物 id（优先）" },
                    "name": { "type": "string", "description": "精确姓名（无 id 时用）" }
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
            "description": "按 id 或精确名称读取项目详情与关联 case。",
            "parameters": {
                "type": "object",
                "properties": {
                    "projectId": { "type": "string" },
                    "name": { "type": "string" }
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
            "description": "读取当前事情（case）摘要：标题/目标/状态/已挂人物与项目 id。不传 caseId 则用会话默认当前 case。",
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
            "description": "新建人物并可选挂到当前 case。姓名必填且不可与已有重名。",
            "parameters": {
                "type": "object",
                "properties": {
                    "name": { "type": "string" },
                    "roleHint": { "type": "string", "description": "角色如老板/产品" },
                    "howToWork": { "type": "string" },
                    "caresAbout": { "type": "string" },
                    "notes": { "type": "string" },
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
            "description": "新建项目并可选挂到当前 case。名称必填且不可重名。",
            "parameters": {
                "type": "object",
                "properties": {
                    "name": { "type": "string" },
                    "goal": { "type": "string" },
                    "risks": { "type": "array", "items": { "type": "string" } },
                    "blockers": { "type": "array", "items": { "type": "string" } },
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
            "description": "更新已有人物画像字段。必须提供 personId 或 name；只改传入的字段，不抹掉 case 关联。",
            "parameters": {
                "type": "object",
                "properties": {
                    "personId": { "type": "string" },
                    "name": { "type": "string", "description": "用于定位；若改姓名请用 newName" },
                    "newName": { "type": "string" },
                    "roleHint": { "type": "string" },
                    "howToWork": { "type": "string" },
                    "caresAbout": { "type": "string" },
                    "notes": { "type": "string" }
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
            "description": "更新已有项目。必须 projectId 或 name；可追加 risks/blockers。",
            "parameters": {
                "type": "object",
                "properties": {
                    "projectId": { "type": "string" },
                    "name": { "type": "string" },
                    "newName": { "type": "string" },
                    "goal": { "type": "string" },
                    "risks": { "type": "array", "items": { "type": "string" } },
                    "blockers": { "type": "array", "items": { "type": "string" } },
                    "appendRisks": { "type": "boolean", "description": "true=追加 risks，默认 false 覆盖（若传了 risks）" }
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
                let lines: Vec<String> = list
                    .iter()
                    .map(|p| {
                        format!(
                            "- id={} | {} | 角色:{} | 合作:{} | 关心:{}",
                            p.id,
                            p.name,
                            p.role_hint,
                            p.how_to_work.chars().take(40).collect::<String>(),
                            p.cares_about.chars().take(30).collect::<String>()
                        )
                    })
                    .collect();
                ok_result(
                    n,
                    if lines.is_empty() {
                        "（暂无人物）".into()
                    } else {
                        format!("人物列表（{}）:\n{}", list.len(), lines.join("\n"))
                    },
                    "list_persons",
                )
            }
            Err(e) => err_result(n, e),
        },
        "list_projects" => match services::list_projects() {
            Ok(list) => {
                let lines: Vec<String> = list
                    .iter()
                    .map(|p| {
                        format!(
                            "- id={} | {} | 目标:{} | 风险:{}条",
                            p.id,
                            p.name,
                            p.goal_one_liner.chars().take(40).collect::<String>(),
                            p.risks.len()
                        )
                    })
                    .collect();
                ok_result(
                    n,
                    if lines.is_empty() {
                        "（暂无项目）".into()
                    } else {
                        format!("项目列表（{}）:\n{}", list.len(), lines.join("\n"))
                    },
                    "list_projects",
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
                            "{}({}|{}|{})",
                            c.title,
                            c.id,
                            c.status.as_str(),
                            c.goal.chars().take(40).collect::<String>()
                        )
                    })
                    .collect();
                let rels: Vec<String> = d
                    .relations
                    .iter()
                    .take(8)
                    .map(|v| {
                        format!(
                            "{}→{}:{}",
                            v.from_name, v.to_name, v.relation.kind
                        )
                    })
                    .collect();
                ok_result(
                    n,
                    format!(
                        "人物 id={}\n姓名={}\n角色={}\n合作={}\n关心={}\n备注={}\n近况更新={:?}\ncaseIds={:?}\n关联事情: {}\n关系边: {}",
                        p.id,
                        p.name,
                        p.role_hint,
                        p.how_to_work,
                        p.cares_about,
                        p.notes,
                        p.candidate_updates.iter().rev().take(3).collect::<Vec<_>>(),
                        p.case_ids,
                        if cases.is_empty() {
                            "无".into()
                        } else {
                            cases.join("; ")
                        },
                        if rels.is_empty() {
                            "无".into()
                        } else {
                            rels.join("; ")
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
                                "{}({}|{})",
                                c.title,
                                c.status.as_str(),
                                c.goal.chars().take(40).collect::<String>()
                            )
                        })
                        .collect();
                    ok_result(
                        n,
                        format!(
                            "项目 id={}\n名称={}\n目标={}\n风险={:?}\n卡点={:?}\n决策={:?}\ncaseIds={:?}\n开放{}/结束{}\n关联事情: {}",
                            p.id,
                            p.name,
                            p.goal_one_liner,
                            p.risks,
                            p.blockers,
                            p.decisions,
                            p.case_ids,
                            d.open_count,
                            d.resolved_count,
                            if cases.is_empty() {
                                "无".into()
                            } else {
                                cases.join("; ")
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
                    .map(|f| format!("[{}] {}", f.status, f.text))
                    .collect();
                ok_result(
                    n,
                    format!(
                        "case id={}\ntitle={}\nstatus={}\ngoal={}\nuserNotes={}\npersonIds={:?}\nprojectIds={:?}\nideaId={:?}\n判断={}\n话术截断={}\n事实:\n{}\ninput截断={}\n材料数={}",
                        c.id,
                        c.title,
                        c.status.as_str(),
                        c.goal,
                        c.user_notes,
                        c.person_ids,
                        c.project_ids,
                        c.idea_id,
                        c.advice.judge.chars().take(200).collect::<String>(),
                        c.advice.speech.chars().take(160).collect::<String>(),
                        if facts.is_empty() {
                            "（无）".into()
                        } else {
                            facts.join("\n")
                        },
                        c.input.chars().take(500).collect::<String>(),
                        c.materials.len()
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
            match services::create_person_manual(name, role, how, cares, notes) {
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
                    ok_result(
                        n,
                        format!("OK 已创建人物 id={} name={}{extra}", p.id, p.name),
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
            match services::create_project_manual(name, goal, risks, blockers, vec![]) {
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
                    ok_result(
                        n,
                        format!("OK 已创建项目 id={} name={}{extra}", p.id, p.name),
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
                            format!("OK 已更新人物 id={} name={}", p.id, p.name),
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
                    let risks = str_vec(&args, "risks");
                    if !risks.is_empty() {
                        if b(&args, &["appendRisks", "append_risks"], false) {
                            for r in risks {
                                if !p.risks.iter().any(|x| x == &r) {
                                    p.risks.push(r);
                                }
                            }
                        } else {
                            p.risks = risks;
                        }
                    }
                    let blockers = str_vec(&args, "blockers");
                    if !blockers.is_empty() {
                        p.blockers = blockers;
                    }
                    p.updated_at = services::now_iso();
                    match services::upsert_project(p) {
                        Ok(p) => ok_result(
                            n,
                            format!("OK 已更新项目 id={} name={}", p.id, p.name),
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
读：list_persons / list_projects / get_person / get_project / get_case_context / list_person_relations
写：create_person / create_project / update_person / update_project
挂接事情：link_person_to_case / link_project_to_case / unlink_*
人物关系图：upsert_person_relation（有向 from→to 的 kind，如汇报）/ delete_person_relation
危险：delete_person / delete_project（必须 confirm=true）
笔记：set_case_user_notes / set_case_goal

成功率规则：
1. 写之前先 list 或 get；禁止编造 personId/projectId。
2. 姓名/项目名定位时必须与 list 结果精确一致。
3. link/unlink 的 caseId 默认真当前 case；不确定时先 get_case_context。
4. 同一轮可多次 tool call；先 load_skills，再按需改实体。
5. delete 仅当用户明确要求清理时使用，且 confirm 必须为 true。
6. 全部 tool 完成后，最后一轮只输出业务 JSON（拆局/方案），不要夹杂解释。
7. 若运行环境无 function call，可输出：
   {"tool":"create_person","arguments":{"name":"张三","roleHint":"老板","linkToCase":true}}
   或 {"tool_calls":[{"name":"load_skills","arguments":{"skill_ids":["1.2"]}}]}"#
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
            "list_person_relations",
            "upsert_person_relation",
            "create_person",
            "link_person_to_case",
            "delete_person",
            "set_case_goal",
        ] {
            assert!(s.contains(name), "missing tool {name}");
        }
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
}
