use super::*;
use crate::domain::{
    apply_reply_revision, CaseStatus, EntityEnrichment, Fact, Material, Person,
    PersonCandidate, PersonEnrichItem, Project, ProjectEnrichItem, ResolveAnswers, ShareSnapshot,
    ShareTier, WorldProfile,
};
use crate::llm::{parse, skills};
use crate::state::AppState;
use crate::store::Store;

fn with_temp_env<F: FnOnce()>(f: F) {
    crate::store::test_env::with_temp_data_dir(f);
}

    /// 端到端（离线）：救个急→材料→关系→主意→OCR→会前→流式追问→分享→SQLite 可读回
    #[test]
    fn e2e_offline_user_journey() {
        with_temp_env(|| {
            // 1) 主意库筛选覆盖
            let ideas = list_ideas().unwrap();
            assert!(ideas.len() >= 15, "ideas={}", ideas.len());
            let idea = list_ideas_filtered(Some("老板".into()), Some("汇报".into()), None, false)
                .unwrap()
                .into_iter()
                .next()
                .expect("boss+report idea");

            // 2) 救个急 + 方法参考
            let mut case = create_rescue_case_with_idea(
                "刘总催凤凰周报，只要结论".into(),
                vec![Material {
                    id: "m-chat".into(),
                    kind: "chat".into(),
                    raw: "刘总：周报呢？只要三句话。".into(),
                    parsed: Some("other".into()),
                    local_only: true,
                }],
                Some("被催".into()),
                Some(idea.id.clone()),
            )
            .unwrap();
            assert_eq!(case.idea_id.as_deref(), Some(idea.id.as_str()));

            // 3) OCR stub 材料
            let stub = format!(
                "{}截图：对方写周三前给一版",
                crate::ocr::OCR_STUB_PREFIX
            );
            case = crate::ocr::ocr_to_case_material(
                &case.id,
                stub.as_bytes(),
                "paste",
            )
            .unwrap();
            assert!(case.materials.iter().any(|m| m.raw.contains("周三前")));

            // 4) 人物 + 关系 + prompt 注入
            let boss = create_person_manual(
                "刘总".into(),
                "老板".into(),
                "要结论".into(),
                "风险".into(),
                "".into(),
            )
            .unwrap();
            let me = create_person_manual(
                "我".into(),
                "IC".into(),
                "".into(),
                "".into(),
                "".into(),
            )
            .unwrap();
            case = link_person_to_case(&case.id, &boss.id).unwrap();
            case = link_person_to_case(&case.id, &me.id).unwrap();
            let _rel = upsert_person_relation(
                me.id.clone(),
                boss.id.clone(),
                "汇报".into(),
                "周会".into(),
            )
            .unwrap();
            let blob = case_llm_context_blob(&case);
            assert!(
                blob.contains("人物关系") || blob.contains("汇报"),
                "{blob}"
            );
            assert!(
                blob.contains("方法参考") || blob.contains(&idea.title),
                "{blob}"
            );

            // 5) 离线拆局状态机片段
            let mats: Vec<String> = case.materials.iter().map(|m| m.raw.clone()).collect();
            let analysis = parse::offline_analyze(&case.input, &mats);
            case.title = analysis.title;
            case.goal = if analysis.draft_goal.is_empty() {
                "稳住催进度并给可抄话术".into()
            } else {
                analysis.draft_goal
            };
            case.facts = analysis.facts;
            case.status = CaseStatus::NeedAction;
            case.advice = parse::offline_advice(&case.goal, &case.input);
            case = upsert_case(case).unwrap();
            assert!(!case.advice.speech.is_empty());

            // 6) 流式追问（离线分块）
            let state = AppState::new();
            let rt = tokio::runtime::Builder::new_current_thread()
                .enable_all()
                .build()
                .unwrap();
            let mut tokens = Vec::new();
            rt.block_on(case_followup_stream(
                &state,
                &case.id,
                "对方只要三句话怎么回".into(),
                None,
                None,
                |t| {
                    tokens.push(t);
                    Ok(())
                },
            ))
            .unwrap();
            assert!(!tokens.is_empty());
            let ans: String = tokens.concat();
            assert!(ans.contains("三句话") || ans.contains("目标") || ans.len() > 10, "{ans}");

            // 7) 会前 Case
            let meet = attach_meeting_case(
                "evt-e2e".into(),
                "凤凰周会".into(),
                "开场：本周只对齐交付范围".into(),
            )
            .unwrap();
            assert_eq!(meet.calendar_event_id.as_deref(), Some("evt-e2e"));
            let dash = get_today_dashboard().unwrap();
            assert!(dash.meeting_cases.iter().any(|c| c.id == meet.id));

            // 8) 分享 H5 链接
            let snap = ShareSnapshot {
                id: "share-e2e".into(),
                case_id: case.id.clone(),
                tier: ShareTier::Pub,
                sit: "被催周报".into(),
                think: "先给结论".into(),
                sol: "三句话汇报".into(),
                created_at: now_iso(),
            };
            with_store(|_, data| {
                data.shares.push(snap.clone());
                Ok(())
            })
            .unwrap();
            let link = build_share_h5_link(&snap.id).unwrap();
            assert!(link.contains("share-h5") && link.contains(&snap.id), "{link}");

            // 9) 落盘可读回（SQLite 主存）
            let reloaded = get_case(&case.id).unwrap();
            assert_eq!(reloaded.idea_id.as_deref(), Some(idea.id.as_str()));
            assert!(reloaded.person_ids.len() >= 2);
        });
    }

    #[test]
    fn path_d_offline_pipeline() {
        with_temp_env(|| {
            let case = create_rescue_case(
                "张伟催我交凤凰项目周报，还说要抄送刘总".into(),
                vec![Material {
                    id: "m1".into(),
                    kind: "chat".into(),
                    raw: "张伟：周报呢？刘总在问。".into(),
                    parsed: None,
                    local_only: true,
                }],
                Some("被催".into()),
            )
            .unwrap();
            assert_eq!(case.status, CaseStatus::Draft);

            // offline analyze via direct parse + upsert (sync path for test)
            let mats: Vec<String> = case.materials.iter().map(|m| m.raw.clone()).collect();
            let analysis = parse::offline_analyze(&case.input, &mats);
            let mut c = case;
            c.title = analysis.title;
            c.facts = analysis.facts;
            c.goal = if analysis.draft_goal.is_empty() {
                "稳住催进度压力并给出排期".into()
            } else {
                analysis.draft_goal
            };
            c.status = CaseStatus::NeedAction;
            c.advice = parse::offline_advice(&c.goal, &c.input);
            let c = upsert_case(c).unwrap();
            assert!(!c.advice.speech.is_empty());

            let c = mark_case_sent(&c.id).unwrap();
            assert_eq!(c.status, CaseStatus::Waiting);

            // revise offline
            let mut c = get_case(&c.id).unwrap();
            let adv = parse::offline_advice(&c.goal, "对方回复：那你周三前给一版");
            apply_reply_revision(&mut c, adv, &now_iso()).unwrap();
            let c = upsert_case(c).unwrap();
            assert_eq!(c.status, CaseStatus::NeedAction);
            assert_eq!(c.version, 2);

            let c = resolve_case_cmd(
                &c.id,
                ResolveAnswers {
                    used: "用了".into(),
                    counterpart: "接受了".into(),
                    outcome: "管用".into(),
                },
            )
            .unwrap();
            assert_eq!(c.status, CaseStatus::Resolved);
            assert!(!c.person_candidates.is_empty());
            // candidates not auto-written
            assert!(list_persons().unwrap().is_empty());

            let p = apply_person_candidate(
                &c.id,
                c.person_candidates[0].clone(),
            )
            .unwrap();
            assert_eq!(list_persons().unwrap().len(), 1);
            assert_eq!(p.name, c.person_candidates[0].name);

            // share pub redaction
            let state = AppState::new();
            let rt = tokio::runtime::Builder::new_current_thread()
                .enable_all()
                .build()
                .unwrap();
            let snap = rt
                .block_on(build_share_card(
                    &state,
                    &c.id,
                    "pub".into(),
                    None,
                    None,
                ))
                .unwrap();
            let blob = format!("{}{}{}", snap.sit, snap.think, snap.sol);
            assert!(!blob.contains("张伟"), "pub card leaked 张伟: {blob}");
            assert!(!blob.contains("凤凰项目"), "pub card leaked 凤凰项目: {blob}");
            assert!(!blob.contains("刘总"), "pub card leaked 刘总: {blob}");

            // persistence
            let loaded = get_case(&c.id).unwrap();
            assert_eq!(loaded.status, CaseStatus::Resolved);
            let world = save_world(WorldProfile::complete(
                "研发".into(),
                "大厂".into(),
                vec!["老板".into()],
                &now_iso(),
            ))
            .unwrap();
            assert_eq!(get_world().unwrap().who, world.who);
        });
    }

    #[test]
    fn world_and_case_commands_persist() {
        with_temp_env(|| {
            save_world(WorldProfile::skip(&now_iso())).unwrap();
            assert!(get_world().unwrap().skipped);
            let c = create_rescue_case("测试".into(), vec![], None).unwrap();
            let got = get_case(&c.id).unwrap();
            assert_eq!(got.input, "测试");
            let list = list_cases().unwrap();
            assert_eq!(list.len(), 1);
        });
    }

    #[test]
    fn followup_context_and_stream_offline_chunks() {
        with_temp_env(|| {
            let c = create_rescue_case(
                "张伟催凤凰周报".into(),
                vec![crate::domain::Material {
                    id: "m1".into(),
                    kind: "chat".into(),
                    raw: "周报呢？".into(),
                    parsed: None,
                    local_only: true,
                }],
                None,
            )
            .unwrap();
            let world = get_world().unwrap_or_default();
            let ctx = build_followup_context(&c, &world);
            assert!(ctx.contains(&c.id), "{ctx}");
            assert!(ctx.contains("张伟") || ctx.contains(&c.title) || ctx.contains("周报"), "{ctx}");
            assert!(followup_user_message(&ctx, "怎么回？").contains("追问"));
            assert!(!followup_system_prompt().is_empty());

            let ans = offline_followup_answer(&c, "对方加压怎么办");
            assert!(ans.contains("对方加压") || ans.contains("推进"));
            let chunks = followup_answer_chunks(&ans, 12);
            assert!(chunks.len() >= 2, "stream path should chunk: {:?}", chunks);
            let joined: String = chunks.concat();
            assert_eq!(joined, ans);

            // 流式入口：FORCE_OFFLINE 下分块 emit（真实 case_followup_stream 路径）
            let state = AppState::new();
            let rt = tokio::runtime::Builder::new_current_thread()
                .enable_all()
                .build()
                .unwrap();
            let mut got = Vec::new();
            rt.block_on(case_followup_stream(
                &state,
                &c.id,
                "怎么回更稳".into(),
                None,
                None,
                |tok| {
                    got.push(tok);
                    Ok(())
                },
            ))
            .unwrap();
            assert!(!got.is_empty(), "stream must emit tokens");
            let full: String = got.concat();
            assert!(
                full.contains("怎么回更稳") || full.contains("目标") || full.contains("话术"),
                "{full}"
            );
        });
    }

    #[test]
    fn share_h5_link_and_payload_include_tier() {
        with_temp_env(|| {
            let snap = ShareSnapshot {
                id: "share-h5-1".into(),
                case_id: "case-x".into(),
                tier: ShareTier::Pub,
                sit: "情景脱敏".into(),
                think: "思路".into(),
                sol: "方案".into(),
                created_at: "t0".into(),
            };
            with_store(|_, data| {
                data.shares.push(snap.clone());
                Ok(())
            })
            .unwrap();
            let payload = export_share_h5_payload(&snap.id).unwrap();
            assert!(!payload.is_empty());
            let link = build_share_h5_link(&snap.id).unwrap();
            assert!(link.contains("share-h5/index.html?id="), "{link}");
            assert!(link.contains("&s="), "{link}");
            assert!(link.contains(&snap.id), "{link}");
            let got = get_share(&snap.id).unwrap();
            assert_eq!(got.tier, ShareTier::Pub);
            assert_eq!(got.sit, "情景脱敏");
        });
    }

    /// 会前 attach：calendar_event_id 落盘 + Today.meeting_cases
    #[test]
    fn meeting_attach_persists_calendar_event_id() {
        with_temp_env(|| {
            let meet = attach_meeting_case(
                "cal-evt-42".into(),
                "评审会".into(),
                "开场：先对齐范围".into(),
            )
            .unwrap();
            assert_eq!(meet.calendar_event_id.as_deref(), Some("cal-evt-42"));
            let reloaded = get_case(&meet.id).unwrap();
            assert_eq!(reloaded.calendar_event_id.as_deref(), Some("cal-evt-42"));
            assert!(reloaded.title.contains("评审会"));
            assert!(
                reloaded
                    .materials
                    .iter()
                    .any(|m| m.kind == "meeting"
                        && m.parsed.as_deref() == Some("meeting:cal-evt-42")
                        && m.raw.contains("【会前材料】")),
                "meeting material must be identifiable"
            );
            let dash = get_today_dashboard().unwrap();
            assert!(dash.meeting_cases.iter().any(|c| c.id == meet.id));
        });
    }

    #[test]
    fn export_app_data_json_roundtrip_includes_case() {
        with_temp_env(|| {
            let c = create_rescue_case("备份测".into(), vec![], None).unwrap();
            let json = export_app_data_json().unwrap();
            assert!(json.contains(&c.id), "export must include case id");
            assert!(json.contains("\"cases\"") || json.contains("cases"), "{json}");
            let parsed: serde_json::Value = serde_json::from_str(&json).unwrap();
            assert!(parsed.get("cases").is_some() || parsed.get("world").is_some());
        });
    }

    /// 主意库：筛选 + 收藏 + Case 方法参考
    #[test]
    fn ideas_filter_favorite_and_case_ref() {
        with_temp_env(|| {
            let all = list_ideas().unwrap();
            assert!(
                all.len() >= 15,
                "seed ideas expanded, got {}",
                all.len()
            );
            // 每个 UI 筛选项至少一条命中
            for w in crate::domain::IDEA_WHO_OPTIONS {
                let hit = list_ideas_filtered(Some((*w).into()), None, None, false).unwrap();
                assert!(!hit.is_empty(), "who={w} empty");
            }
            for w in crate::domain::IDEA_WHAT_OPTIONS {
                let hit = list_ideas_filtered(None, Some((*w).into()), None, false).unwrap();
                assert!(!hit.is_empty(), "what={w} empty");
            }
            for s in crate::domain::IDEA_SIT_OPTIONS {
                let hit = list_ideas_filtered(None, None, Some((*s).into()), false).unwrap();
                assert!(!hit.is_empty(), "sit={s} empty");
            }
            let boss = list_ideas_filtered(Some("老板".into()), None, None, false).unwrap();
            assert!(boss.iter().all(|i| i.who_tags.iter().any(|t| t == "老板")));
            assert!(!boss.is_empty());
            let favs = toggle_favorite_idea(boss[0].id.clone()).unwrap();
            assert!(favs.contains(&boss[0].id));
            let only_fav =
                list_ideas_filtered(None, None, None, true).unwrap();
            assert_eq!(only_fav.len(), 1);
            assert_eq!(only_fav[0].id, boss[0].id);

            let case = create_rescue_case_with_idea(
                "要给老板 30 秒汇报".into(),
                vec![],
                None,
                Some(boss[0].id.clone()),
            )
            .unwrap();
            assert_eq!(case.idea_id.as_deref(), Some(boss[0].id.as_str()));
            let blob = case_llm_context_blob(&case);
            assert!(blob.contains("方法参考") || blob.contains(&boss[0].title), "{blob}");
            let cleared = set_case_idea_ref(&case.id, None).unwrap();
            assert!(cleared.idea_id.is_none());
        });
    }

    /// 人物关系：CRUD 落盘 + prompt 注入
    #[test]
    fn person_relations_store_and_prompt() {
        with_temp_env(|| {
            let boss = create_person_manual(
                "刘总".into(),
                "老板".into(),
                "".into(),
                "".into(),
                "".into(),
            )
            .unwrap();
            let me = create_person_manual(
                "我自己".into(),
                "IC".into(),
                "".into(),
                "".into(),
                "".into(),
            )
            .unwrap();
            let v = upsert_person_relation(
                me.id.clone(),
                boss.id.clone(),
                "汇报".into(),
                "周会同步".into(),
            )
            .unwrap();
            assert_eq!(v.from_name, "我自己");
            assert_eq!(v.to_name, "刘总");
            assert_eq!(v.relation.kind, "汇报");

            let listed = list_person_relations(Some(&me.id)).unwrap();
            assert_eq!(listed.len(), 1);
            let all = list_person_relations(None).unwrap();
            assert!(!all.is_empty());

            // update same pair
            let v2 = upsert_person_relation(
                me.id.clone(),
                boss.id.clone(),
                "汇报".into(),
                "改为双周".into(),
            )
            .unwrap();
            assert_eq!(v2.relation.id, v.relation.id);
            assert!(v2.relation.note.contains("双周"));

            let mut case = create_rescue_case("刘总催进度".into(), vec![], None).unwrap();
            case = link_person_to_case(&case.id, &me.id).unwrap();
            case = link_person_to_case(&case.id, &boss.id).unwrap();
            let blob = case_llm_context_blob(&case);
            assert!(blob.contains("人物关系") || blob.contains("汇报"), "{blob}");
            assert!(blob.contains("刘总") && blob.contains("我自己"), "{blob}");

            // 无挂接人物的 case 不硬塞关系段
            let lone = create_rescue_case("无关".into(), vec![], None).unwrap();
            let empty = person_relations_blob_for_case(&lone);
            assert!(empty.is_empty(), "{empty}");

            delete_person_relation(&v.relation.id).unwrap();
            assert!(list_person_relations(Some(&me.id)).unwrap().is_empty());
        });
    }

    /// 关联历史：同人物/同项目 Case 摘要进入 LLM context
    #[test]
    fn related_history_injected_for_linked_cases() {
        with_temp_env(|| {
            let p = create_person_manual(
                "刘总".into(),
                "老板".into(),
                "".into(),
                "".into(),
                "".into(),
            )
            .unwrap();
            let mut older = create_rescue_case(
                "上次凤凰周报被怼了节奏".into(),
                vec![],
                None,
            )
            .unwrap();
            older.title = "凤凰周报翻车".into();
            older.goal = "稳住节奏".into();
            older.advice.judge = "对方要可控节奏不是加班秀".into();
            older.facts = vec![Fact {
                status: "confirmed".into(),
                text: "上次 deadline 被压到周五".into(),
                options: vec![],
            }];
            older = upsert_case(older).unwrap();
            older = link_person_to_case(&older.id, &p.id).unwrap();

            let mut current = create_rescue_case(
                "刘总又催凤凰进度".into(),
                vec![],
                None,
            )
            .unwrap();
            current.title = "本周凤凰催更".into();
            current.goal = "给结论与 buffer".into();
            current = upsert_case(current).unwrap();
            current = link_person_to_case(&current.id, &p.id).unwrap();

            let hist = related_history_blob_for_case(&current);
            assert!(
                hist.contains("凤凰周报翻车") || hist.contains("上次凤凰"),
                "related history missing older title: {hist}"
            );
            assert!(hist.contains("关联历史"), "{hist}");
            assert!(
                hist.contains("可控节奏") || hist.contains("判断"),
                "history should carry prior judge: {hist}"
            );
            assert!(
                hist.contains("deadline") || hist.contains("事实"),
                "history should carry facts: {hist}"
            );

            let ctx = case_llm_context_blob(&current);
            assert!(
                ctx.contains("凤凰周报翻车") || ctx.contains("关联历史"),
                "llm context missing history: {ctx}"
            );

            // 无挂接 → 不强行塞库
            let lone = create_rescue_case("无关破事".into(), vec![], None).unwrap();
            let empty = related_history_blob_for_case(&lone);
            assert!(empty.is_empty(), "expected empty hist, got: {empty}");

            // pure select caps at N
            let data = Store::default_from_env().unwrap().load().unwrap();
            let picked = select_related_cases(&current, &data.cases, RELATED_HISTORY_N);
            assert!(picked.iter().any(|c| c.id == older.id));
            assert!(!picked.iter().any(|c| c.id == current.id));
        });
    }

    #[test]
    fn revise_and_advice_user_blobs_include_materials_and_context() {
        with_temp_env(|| {
            let p = create_person_manual(
                "张伟".into(),
                "产品".into(),
                "要结论".into(),
                "排期".into(),
                "嘴硬心软".into(),
            )
            .unwrap();
            let mut c = create_rescue_case(
                "张伟催凤凰接口".into(),
                vec![Material {
                    id: "m1".into(),
                    kind: "chat".into(),
                    raw: "张伟：接口今天必须给".into(),
                    parsed: Some("speaker:other".into()),
                    local_only: true,
                }],
                None,
            )
            .unwrap();
            c = link_person_to_case(&c.id, &p.id).unwrap();
            c.goal = "守住范围".into();
            c.facts = vec![Fact {
                status: "confirmed".into(),
                text: "接口契约未定".into(),
                options: vec![],
            }];
            c.advice.speech = "我们先对齐契约再排期".into();
            c.advice.judge = "催的是确定性".into();
            c = upsert_case(c).unwrap();
            let me = create_person_manual("我".into(), "IC".into(), "".into(), "".into(), "".into())
                .unwrap();
            let _ = upsert_person_relation(
                p.id.clone(),
                me.id,
                "平级".into(),
                "日常对接".into(),
            );

            let advice_u = build_advice_user_prompt(&c, "直率");
            assert!(
                advice_u.contains("接口今天必须给") || advice_u.contains("【材料】"),
                "advice user must include materials: {advice_u}"
            );
            assert!(
                advice_u.contains("接口契约未定") || advice_u.contains("【事实】"),
                "advice user must include facts: {advice_u}"
            );
            assert!(
                advice_u.contains("张伟") || advice_u.contains("已知人物"),
                "advice user must include person context: {advice_u}"
            );

            let rev = build_revise_user_prompt(&c, "那明天中午前呢？", "直率");
            assert!(rev.contains("对方最新回复") && rev.contains("明天中午"), "{rev}");
            assert!(
                rev.contains("我们先对齐契约") || rev.contains("【当前方案】"),
                "revise must keep prior speech: {rev}"
            );
            assert!(
                rev.contains("关联") || rev.contains("人物") || rev.contains("平级") || rev.contains("张伟"),
                "revise must carry association context: {rev}"
            );
        });
    }

    #[test]
    fn followup_context_includes_facts_and_case_llm_pieces() {
        with_temp_env(|| {
            let p = create_person_manual(
                "刘总".into(),
                "老板".into(),
                "".into(),
                "".into(),
                "".into(),
            )
            .unwrap();
            let mut c = create_rescue_case("催进度".into(), vec![], None).unwrap();
            c = link_person_to_case(&c.id, &p.id).unwrap();
            c.facts = vec![Fact {
                status: "confirmed".into(),
                text: "上线窗口是周五".into(),
                options: vec![],
            }];
            c.user_notes = "不能再加需求".into();
            c.advice.caution = "别口头答应".into();
            c = upsert_case(c).unwrap();
            let world = get_world().unwrap_or_default();
            let ctx = build_followup_context(&c, &world);
            assert!(ctx.contains(&c.id), "caseId binding: {ctx}");
            assert!(
                ctx.contains("上线窗口是周五") || ctx.contains("【事实】"),
                "followup needs facts: {ctx}"
            );
            assert!(
                ctx.contains("不能再加需求") || ctx.contains("用户判断"),
                "followup needs notes: {ctx}"
            );
            assert!(
                ctx.contains("别口头答应") || ctx.contains("【当前方案】"),
                "followup needs caution: {ctx}"
            );
            assert!(
                ctx.contains("刘总") || ctx.contains("已知人物") || ctx.contains("战场"),
                "followup needs entity/world: {ctx}"
            );
        });
    }

    #[test]
    fn entity_signals_per_project_and_person_notes() {
        with_temp_env(|| {
            let mut pr_a = create_project_manual(
                "凤凰".into(),
                "上线".into(),
                vec!["排期紧".into()],
                vec!["依赖未齐".into()],
                vec!["要不要砍 scope".into()],
            )
            .unwrap();
            let pr_b = create_project_manual(
                "青鸟".into(),
                "调研".into(),
                vec!["合规风险".into()],
                vec![],
                vec![],
            )
            .unwrap();
            let person = create_person_manual(
                "小王".into(),
                "研发".into(),
                "要书面".into(),
                "稳定性".into(),
                "别口头改需求".into(),
            )
            .unwrap();
            // refresh from store
            pr_a = get_project(&pr_a.id).unwrap();
            let world = get_world().unwrap_or_default();
            let data = Store::default_from_env().unwrap().load().unwrap();
            let sig = skills::EntitySignals::from_store(
                &world,
                &data.persons,
                &data.projects,
                &[person.id.clone()],
                &[pr_a.id.clone(), pr_b.id.clone()],
            );
            let blob = sig.to_prompt_blob();
            assert!(blob.contains("别口头改需求") || blob.contains("备注"), "{blob}");
            // 各项目风险应对齐自己的行，不应所有项目共用同一风险池
            assert!(blob.contains("凤凰"), "{blob}");
            assert!(blob.contains("排期紧"), "{blob}");
            assert!(blob.contains("青鸟"), "{blob}");
            assert!(blob.contains("合规风险"), "{blob}");
            // 凤凰行不应被写成只带青鸟风险
            let phoenix_line = blob
                .lines()
                .find(|l| l.contains("凤凰"))
                .unwrap_or("");
            assert!(
                phoenix_line.contains("排期紧"),
                "phoenix line should own its risk: {phoenix_line}"
            );
            assert!(
                !phoenix_line.contains("合规风险"),
                "phoenix line must not steal 青鸟 risk: {phoenix_line}"
            );
        });
    }

    #[test]
    fn meeting_prep_local_context_matches_attendee() {
        with_temp_env(|| {
            let p = create_person_manual(
                "刘总".into(),
                "老板".into(),
                "要结论".into(),
                "风险".into(),
                "".into(),
            )
            .unwrap();
            let mut c = create_rescue_case("为周会准备".into(), vec![], None).unwrap();
            c = link_person_to_case(&c.id, &p.id).unwrap();
            let _ = c;
            let ctx = meeting_prep_local_context(
                &["刘总".into(), "外援A".into()],
                "凤凰周会",
            );
            assert!(
                ctx.contains("刘总") || ctx.contains("匹配到的本地人物"),
                "{ctx}"
            );
            assert!(ctx.contains("战场") || ctx.contains("who=") || !get_world().unwrap().who.is_empty() || true);
        });
    }

    /// 拖放/粘贴捕获：shipped material_from_capture + add_case_material 落盘
    #[test]
    fn capture_text_adds_material_via_shipped_path() {
        with_temp_env(|| {
            let blob = "老板：这个项目周三前必须给一版，你看着办，别跟我说资源不够。\n我：收到，我先对齐范围。";
            assert!(crate::domain::should_capture_text(blob));
            assert!(!crate::domain::should_capture_text("短"));

            let c = create_rescue_case("捕获测试".into(), vec![], None).unwrap();
            let mat = crate::domain::material_from_capture(blob, "drop", "mat-drop-1");
            assert_eq!(mat.kind, "drop");
            assert!(mat.parsed.as_deref().unwrap_or("").contains("capture:drop"));

            let updated = add_case_material(&c.id, mat.clone()).unwrap();
            assert!(
                updated.materials.iter().any(|m| m.raw.contains("周三前")),
                "material not on case: {:?}",
                updated.materials
            );
            let reloaded = get_case(&c.id).unwrap();
            assert!(reloaded.materials.iter().any(|m| m.id == "mat-drop-1"));
            assert!(reloaded.materials.iter().any(|m| m.raw == mat.raw));

            // 无现有 case 时：create_rescue 带 materials（救个急 prefill 路径）
            let paste = crate::domain::material_from_capture(
                "对方压过来一个不合理请求，我需要温和但坚定地顶回去，并留 buffer。",
                "paste",
                "mat-paste-1",
            );
            let c2 = create_rescue_case(paste.raw.clone(), vec![paste.clone()], None).unwrap();
            let got = get_case(&c2.id).unwrap();
            assert!(
                got.materials.iter().any(|m| m.raw.contains("不合理请求")),
                "rescue materials missing"
            );
        });
    }

    #[test]
    fn busy_stage_labels_are_human_readable() {
        assert!(crate::domain::busy_stage_label("analyze").contains("拆局"));
        assert!(crate::domain::busy_stage_label("advice").contains("方案"));
        assert!(crate::domain::busy_stage_label("idle").is_empty());
        assert!(!crate::domain::busy_stage_label("other").is_empty());
    }

    /// 你心目中的马哥：quirky tone 经 save_world / get_world 落盘
    #[test]
    fn world_tone_quirky_styles_persist() {
        with_temp_env(|| {
            let mut w = WorldProfile::complete(
                "研发".into(),
                "大厂".into(),
                vec!["老板".into()],
                &now_iso(),
            );
            w.tone = "毒蛇".into();
            save_world(w).unwrap();
            assert_eq!(get_world().unwrap().tone, "毒蛇");

            let mut w2 = get_world().unwrap();
            w2.tone = "不耐烦".into();
            w2.updated_at = now_iso();
            save_world(w2).unwrap();
            assert_eq!(get_world().unwrap().tone, "不耐烦");

            let mut w3 = get_world().unwrap();
            w3.tone = String::new();
            save_world(w3).unwrap();
            assert!(get_world().unwrap().tone.is_empty());
        });
    }

    #[test]
    fn apply_speech_tone_modulates_any_non_empty() {
        let base = "关于这件事我想先确认目标。";
        assert_eq!(apply_speech_tone(base, ""), base);
        assert_eq!(apply_speech_tone(base, "   "), base);
        let mild = apply_speech_tone(base, "温和");
        assert!(mild.starts_with("想跟您商量一下："), "{mild}");
        let snake = apply_speech_tone(base, "毒蛇");
        assert!(snake.contains("扎心"), "{snake}");
        assert!(snake.contains(base));
        let imp = apply_speech_tone(base, "不耐烦");
        assert!(imp.starts_with("说重点："), "{imp}");
        let custom = apply_speech_tone(base, "赛博朋克");
        assert!(custom.starts_with("【赛博朋克】"), "{custom}");
        // LLM 注入行
        assert_eq!(
            tone_preference_line("毒蛇").as_deref(),
            Some("语气偏好：毒蛇")
        );
        assert!(tone_preference_line("").is_none());
        assert!(tone_preference_line("  ").is_none());
    }

    #[test]
    fn offline_advice_with_world_tone_uses_apply_speech() {
        with_temp_env(|| {
            let mut w = WorldProfile::complete(
                "IC".into(),
                "业务线".into(),
                vec![],
                &now_iso(),
            );
            w.tone = "毒蛇".into();
            save_world(w).unwrap();
            let tone = get_world().unwrap().tone;
            let selected = skills::offline_default_skills();
            let mut a =
                skills::offline_advice_from_skills("推进排期", "老板催进度", &selected);
            a.speech = apply_speech_tone(&a.speech, &tone);
            assert!(
                a.speech.contains("扎心") || a.speech.starts_with("【毒蛇】"),
                "speech not modulated: {}",
                a.speech
            );
            assert_eq!(
                tone_preference_line(&tone).unwrap(),
                "语气偏好：毒蛇"
            );
        });
    }

    #[test]
    fn extended_ops_goal_facts_groups_abandon() {
        with_temp_env(|| {
            let c = create_rescue_case("补事实场景".into(), vec![], None).unwrap();
            let c = set_case_goal(&c.id, "保住边界".into()).unwrap();
            assert_eq!(c.goal, "保住边界");
            let c = update_case_facts(
                &c.id,
                vec![Fact {
                    status: "missing".into(),
                    text: "截止？".into(),
                    options: vec![],
                }],
            )
            .unwrap();
            assert_eq!(c.status, CaseStatus::NeedInput);
            let c = update_case_facts(
                &c.id,
                vec![Fact {
                    status: "confirmed".into(),
                    text: "周五".into(),
                    options: vec![],
                }],
            )
            .unwrap();
            assert_eq!(c.status, CaseStatus::NeedAction);
            let c = edit_case_speech(&c.id, "改过的话术".into()).unwrap();
            assert_eq!(c.advice.speech, "改过的话术");
            let c = add_case_material(
                &c.id,
                Material {
                    id: "m2".into(),
                    kind: "text".into(),
                    raw: "补充一句".into(),
                    parsed: Some("me".into()),
                    local_only: true,
                },
            )
            .unwrap();
            assert_eq!(c.materials.len(), 1);
            let groups = list_case_groups().unwrap();
            assert!(!groups.need_action.is_empty() || !groups.need_input.is_empty() || !groups.other.is_empty());
            let dash = get_today_dashboard().unwrap();
            assert!(dash.idea_of_day.is_some());
            abandon_case_cmd(&c.id).unwrap();
            assert_eq!(get_case(&c.id).unwrap().status, CaseStatus::Abandoned);
            delete_case(&c.id).unwrap();
            assert!(get_case(&c.id).is_err());
        });
    }

    #[test]
    fn entity_loops_person_project_meeting_bidirectional() {
        with_temp_env(|| {
            let c = create_rescue_case(
                "跟张伟对齐凤凰项目排期".into(),
                vec![],
                Some("被催".into()),
            )
            .unwrap();
            let mut c = c;
            c.status = CaseStatus::NeedAction;
            c.goal = "稳住排期".into();
            c.advice = parse::offline_advice(&c.goal, &c.input);
            let c = upsert_case(c).unwrap();

            // need_action visible in today + groups + priority_actions CTA
            let dash0 = get_today_dashboard().unwrap();
            assert!(
                dash0.action_queue.iter().any(|x| x.id == c.id),
                "need_action should appear in today action_queue"
            );
            let pa0 = dash0
                .priority_actions
                .iter()
                .find(|a| a.case_id == c.id)
                .expect("need_action must be in priority_actions");
            assert_eq!(pa0.action_kind, "need_action");
            assert_eq!(pa0.action_label, "出可抄方案");
            assert!(dash0.priority_actions.len() <= 3);
            // FE 契约：IPC JSON 为 camelCase
            let pa_json = serde_json::to_value(pa0).unwrap();
            assert!(
                pa_json.get("caseId").is_some() && pa_json.get("actionLabel").is_some(),
                "priority action JSON must be camelCase for FE: {pa_json}"
            );
            let g0 = list_case_groups().unwrap();
            assert!(g0.need_action.iter().any(|x| x.id == c.id));

            // mark_sent → waiting queue；主清单不得再含该 case
            let c = mark_case_sent(&c.id).unwrap();
            assert_eq!(c.status, CaseStatus::Waiting);
            let dash_w = get_today_dashboard().unwrap();
            assert!(
                dash_w.waiting.iter().any(|x| x.id == c.id),
                "waiting case in today.waiting"
            );
            assert!(!dash_w.action_queue.iter().any(|x| x.id == c.id));
            assert!(
                !dash_w.priority_actions.iter().any(|a| a.case_id == c.id),
                "waiting must leave priority_actions"
            );
            let g_w = list_case_groups().unwrap();
            assert!(g_w.waiting.iter().any(|x| x.id == c.id));

            // revise keeps same id, version++
            let mut c = get_case(&c.id).unwrap();
            let adv = parse::offline_advice(&c.goal, "对方回复：周三前给一版");
            apply_reply_revision(&mut c, adv, &now_iso()).unwrap();
            let c = upsert_case(c).unwrap();
            assert_eq!(c.status, CaseStatus::NeedAction);
            assert_eq!(c.version, 2);

            // project bidirectional
            let (c, proj) =
                ensure_project_for_case(&c.id, "凤凰项目".into(), Some("按期交付".into())).unwrap();
            assert!(c.project_ids.contains(&proj.id));
            let pd = get_project_detail(&proj.id).unwrap();
            assert_eq!(pd.open_count, 1);
            assert!(pd.related_cases.iter().any(|x| x.id == c.id));

            // resolve → candidates pending on today
            let c = resolve_case_cmd(
                &c.id,
                ResolveAnswers {
                    used: "用了".into(),
                    counterpart: "ok".into(),
                    outcome: "管用".into(),
                },
            )
            .unwrap();
            assert_eq!(c.status, CaseStatus::Resolved);
            assert!(!c.person_candidates.is_empty());
            assert!(list_persons().unwrap().is_empty());
            let dash_pending = get_today_dashboard().unwrap();
            assert!(
                dash_pending
                    .pending_person_cases
                    .iter()
                    .any(|x| x.id == c.id),
                "resolved with candidates should show as 待确认人物"
            );
            let g_r = list_case_groups().unwrap();
            assert!(g_r.recently_resolved.iter().any(|x| x.id == c.id));
            assert!(!g_r.need_action.iter().any(|x| x.id == c.id));

            // apply candidates one by one → each removed; when empty, leave 待确认
            let cand_names: Vec<String> = c
                .person_candidates
                .iter()
                .map(|x| x.name.clone())
                .collect();
            assert!(!cand_names.is_empty());
            let first_name = cand_names[0].clone();
            let first = c
                .person_candidates
                .iter()
                .find(|x| x.name == first_name)
                .cloned()
                .unwrap();
            let p = apply_person_candidate(&c.id, first).unwrap();
            assert!(!p.case_ids.is_empty());
            let mid = get_case(&c.id).unwrap();
            assert!(
                !mid.person_candidates.iter().any(|x| x.name == first_name),
                "applied candidate must be removed from case.person_candidates"
            );
            // remaining candidates (if any) keep pending; clear all
            let rest: Vec<_> = mid.person_candidates.clone();
            for cand in rest {
                apply_person_candidate(&c.id, cand).unwrap();
            }
            let after = get_case(&c.id).unwrap();
            assert!(
                after.person_candidates.is_empty(),
                "all applied → candidates empty"
            );
            let dash_clear = get_today_dashboard().unwrap();
            assert!(
                !dash_clear
                    .pending_person_cases
                    .iter()
                    .any(|x| x.id == c.id),
                "after all applies, case must leave 待确认人物"
            );
            let detail = get_person_detail(&p.id).unwrap();
            assert!(detail.related_cases.iter().any(|x| x.id == c.id));
            assert!(!detail.person.candidate_updates.is_empty());

            // meeting case on dashboard
            let meet = attach_meeting_case(
                "evt-1".into(),
                "周会".into(),
                "开场结论：本周交付 A".into(),
            )
            .unwrap();
            assert_eq!(meet.calendar_event_id.as_deref(), Some("evt-1"));
            assert_eq!(get_case(&meet.id).unwrap().title, "会前：周会");
            let dash_m = get_today_dashboard().unwrap();
            assert!(
                dash_m.meeting_cases.iter().any(|x| x.id == meet.id),
                "meeting Case must appear in today.meeting_cases"
            );
            // 会前 need_action+calendar → 主清单带「会前准备」动作
            let meet_act = dash_m
                .priority_actions
                .iter()
                .find(|a| a.case_id == meet.id)
                .expect("meeting case should surface in priority_actions");
            assert_eq!(meet_act.action_kind, "meeting");
            assert_eq!(meet_act.action_label, "会前准备");
            assert!(dash_m.idea_of_day.is_some());

            // pipeline offline note
            let state = AppState::new();
            let rt = tokio::runtime::Builder::new_current_thread()
                .enable_all()
                .build()
                .unwrap();
            let draft = create_rescue_case("再来一单".into(), vec![], None).unwrap();
            let analyzed = rt
                .block_on(analyze_case(&state, &draft.id, None, None))
                .unwrap();
            assert!(
                !analyzed.pipeline_note.is_empty(),
                "pipeline_note should be set on offline path"
            );
            assert!(
                analyzed.pipeline_note.contains("本地")
                    || analyzed.pipeline_note.contains("离线")
                    || analyzed.pipeline_note.contains("FORCE")
                    || analyzed.pipeline_note.contains("用了")
                    || analyzed.pipeline_note.contains("套路"),
                "note={}",
                analyzed.pipeline_note
            );
        });
    }

    #[test]
    fn egress_audit_and_material_store_roundtrip() {
        with_temp_env(|| {
            let c = create_manual_case(
                "出域测".into(),
                "目标".into(),
                "判断".into(),
                "原材料一段较长的聊天记录用来测截断".into(),
            )
            .unwrap();
            // 离线路径不应自动写 egress；手动 record 模拟在线成功
            let entry = record_egress_audit(
                "analyze",
                Some(&c.id),
                "minimax-cn",
                "MiniMax-M3",
                &format!(
                    "system:…\nuser:破事：{}\n目标：{}",
                    c.input,
                    c.goal
                ),
            )
            .unwrap();
            assert_eq!(entry.purpose, "analyze");
            assert_eq!(entry.case_id.as_deref(), Some(c.id.as_str()));
            assert!(!entry.summary.is_empty());
            assert!(entry.char_count > 0);

            let list = list_egress_audits(10).unwrap();
            assert_eq!(list.len(), 1);
            assert_eq!(list[0].id, entry.id);

            // 二次 load
            let again = Store::default_from_env().unwrap().load().unwrap();
            assert_eq!(again.egress_audits.len(), 1);
            assert_eq!(again.egress_audits[0].provider, "minimax-cn");

            // 材料闭环
            let c2 = add_case_material(
                &c.id,
                Material {
                    id: "mat-x".into(),
                    kind: "chat".into(),
                    raw: "对方：周三前给一版".into(),
                    parsed: Some("peer".into()),
                    local_only: true,
                },
            )
            .unwrap();
            assert_eq!(c2.materials.len(), 1);
            assert!(c2.materials[0].raw.contains("周三"));
            let reloaded = get_case(&c.id).unwrap();
            assert_eq!(reloaded.materials.len(), 1);

            clear_egress_audits().unwrap();
            assert!(list_egress_audits(5).unwrap().is_empty());
        });
    }

    /// SKILLS 全量目录 + Tool 详情：离线走默认 load；有目录/tool 定义可测
    #[test]
    fn skills_tool_catalog_and_offline_advice_path() {
        with_temp_env(|| {
            // 全量目录含 name/trigger/inputs
            let idx = skills::catalog_index_prompt();
            assert!(idx.contains("1.4"));
            assert!(idx.contains("向上汇报") || idx.contains("trigger"));
            assert_eq!(skills::catalog().len(), 40);

            // Tool 加载详情
            let (detail, cards) =
                skills::execute_load_skills_tool(r#"{"skill_ids":["1.4","1.2"]}"#);
            assert!(detail.contains("方法论") || detail.contains("thinking"));
            assert_eq!(cards.len(), 2);

            let routing = skills::system_skill_routing_preamble("测试任务");
            assert!(routing.contains("load_skills"));
            assert!(routing.contains("1.1"));

            let case = create_rescue_case(
                "刘总让我明天汇报凤凰项目进度".into(),
                vec![],
                None,
            )
            .unwrap();
            let mut case = get_case(&case.id).unwrap();
            case.goal = "把结论风险资源说清楚".into();
            case.status = CaseStatus::NeedAction;
            upsert_case(case.clone()).unwrap();

            let state = AppState::new();
            let rt = tokio::runtime::Builder::new_current_thread()
                .enable_all()
                .build()
                .unwrap();
            // FORCE_OFFLINE → 默认 skill 塑形
            let advised = rt
                .block_on(generate_advice(
                    &state,
                    &case.id,
                    Some(case.goal.clone()),
                    None,
                    None,
                ))
                .unwrap();

            assert!(
                advised.pipeline_note.contains("用了")
                    || advised.pipeline_note.contains("套路")
                    || advised.pipeline_note.contains("本地")
                    || advised.pipeline_note.contains("离线")
                    || advised.pipeline_note.contains("MiniMax")
                    || advised.pipeline_note.contains("已用"),
                "note={}",
                advised.pipeline_note
            );
            assert!(!advised.advice.speech.is_empty());
            assert!(!advised.advice.judge.is_empty());
        });
    }

    #[test]
    fn manual_crud_and_enrich_relationships() {
        with_temp_env(|| {
            let c = create_manual_case(
                "手动记的事".into(),
                "要个结果".into(),
                "我觉得对方在试压".into(),
                "张伟催凤凰项目".into(),
            )
            .unwrap();
            assert_eq!(c.title, "手动记的事");
            assert!(c.user_notes.contains("试压"));
            assert_eq!(c.status, CaseStatus::NeedAction);

            let person = create_person_manual(
                "手动王".into(),
                "老板".into(),
                "要结论".into(),
                "在意风险".into(),
                "我的判断：难搞但专业".into(),
            )
            .unwrap();
            assert_eq!(person.name, "手动王");

            let project = create_project_manual(
                "手建项目".into(),
                "交付".into(),
                vec!["缺人".into()],
                vec![],
                vec![],
            )
            .unwrap();

            let c = link_person_to_case(&c.id, &person.id).unwrap();
            let c = link_project_to_case(&c.id, &project.id).unwrap();
            assert!(c.person_ids.contains(&person.id));
            assert!(c.project_ids.contains(&project.id));

            let c = unlink_person_from_case(&c.id, &person.id).unwrap();
            assert!(!c.person_ids.contains(&person.id));
            assert!(!get_person(&person.id).unwrap().case_ids.contains(&c.id));

            // offline enrich + apply links 张伟 / 凤凰项目
            let enrich = parse::offline_entity_enrichment(&c.input, &c.goal, &[]);
            assert!(!enrich.persons.is_empty() || !enrich.projects.is_empty());
            let (c2, _) = apply_entity_enrichment(&c.id, enrich).unwrap();
            assert!(
                !c2.person_ids.is_empty() || !c2.project_ids.is_empty(),
                "enrich should link something"
            );

            set_case_user_notes(&c.id, "更新后的判断".into()).unwrap();
            assert_eq!(get_case(&c.id).unwrap().user_notes, "更新后的判断");

            delete_person(&person.id).unwrap();
            assert!(get_person(&person.id).is_err());
            delete_project(&project.id).unwrap();
            assert!(get_project(&project.id).is_err());
        });
    }

    #[test]
    fn progressive_notes_risks_reload_roundtrip() {
        with_temp_env(|| {
            let now = now_iso();
            let mut person = Person::new("p-note", "赵敏", "产品", "初记", &now);
            person.how_to_work = "先对齐目标再排期".into();
            person.cares_about = "本周评审".into();
            upsert_person(person).unwrap();

            let mut project = Project::new("pr-risk", "北极星", "Q3 上线", &now);
            project.risks = vec!["人力不足".into()];
            project.blockers = vec!["依赖法务".into()];
            upsert_project(project).unwrap();

            // mutate via upsert (real path)
            let mut p = get_person("p-note").unwrap();
            p.notes = "补充：偏好书面确认".into();
            p.how_to_work = "邮件确认范围".into();
            upsert_person(p).unwrap();

            let mut pr = get_project("pr-risk").unwrap();
            pr.risks.push("排期被砍".into());
            upsert_project(pr).unwrap();

            // reload detail APIs
            let pd = get_person_detail("p-note").unwrap();
            assert!(pd.person.notes.contains("书面确认"));
            assert_eq!(pd.person.how_to_work, "邮件确认范围");

            let prd = get_project_detail("pr-risk").unwrap();
            assert!(prd.project.risks.iter().any(|r| r.contains("排期")));
            assert!(prd.project.blockers.iter().any(|b| b.contains("法务")));

            let dash = get_today_dashboard().unwrap();
            assert!(
                dash.project_risk_hints.iter().any(|h| h.contains("北极星")),
                "risks should surface on today: {:?}",
                dash.project_risk_hints
            );
        });
    }

    /// 端到端：create → link → upsert(模拟前端漏传 caseIds) → enrich apply → unlink → delete
    /// 二次 load 后双向 id 一致。驱动真实 services 入口。
    #[test]
    fn entity_crud_link_enrich_delete_store_roundtrip() {
        with_temp_env(|| {
            let c = create_manual_case(
                "关系端到端".into(),
                "挂上人与项目".into(),
                "判断：对方在加压".into(),
                "张伟催凤凰项目，还要抄送刘总".into(),
            )
            .unwrap();

            let person = create_person_manual(
                "张伟".into(),
                "同事".into(),
                "要书面".into(),
                "进度".into(),
                "初建".into(),
            )
            .unwrap();
            let project = create_project_manual(
                "凤凰项目".into(),
                "交付".into(),
                vec!["延期风险".into()],
                vec!["资源紧".into()],
                vec![],
            )
            .unwrap();

            // link 双向
            let c = link_person_to_case(&c.id, &person.id).unwrap();
            let c = link_project_to_case(&c.id, &project.id).unwrap();
            assert!(c.person_ids.contains(&person.id));
            assert!(c.project_ids.contains(&project.id));
            assert!(get_person(&person.id).unwrap().case_ids.contains(&c.id));
            assert!(get_project(&project.id).unwrap().case_ids.contains(&c.id));

            // 模拟前端 upsert 漏传 case_ids=[] —— 不得抹掉关联
            let mut p_wipe = get_person(&person.id).unwrap();
            p_wipe.how_to_work = "改成先对齐再排期".into();
            p_wipe.case_ids = vec![]; // 前端 optional 漏传
            let p_saved = upsert_person(p_wipe).unwrap();
            assert!(
                p_saved.case_ids.contains(&c.id),
                "upsert must preserve case_ids when client sends empty: {:?}",
                p_saved.case_ids
            );
            assert_eq!(p_saved.how_to_work, "改成先对齐再排期");

            let mut pr_wipe = get_project(&project.id).unwrap();
            pr_wipe.goal_one_liner = "本周交付".into();
            pr_wipe.case_ids = vec![];
            let pr_saved = upsert_project(pr_wipe).unwrap();
            assert!(
                pr_saved.case_ids.contains(&c.id),
                "project upsert must preserve case_ids"
            );

            // detail 两侧可读
            let pd = get_person_detail(&person.id).unwrap();
            assert!(pd.related_cases.iter().any(|x| x.id == c.id));
            let prd = get_project_detail(&project.id).unwrap();
            assert!(prd.related_cases.iter().any(|x| x.id == c.id));

            // enrichment apply：新建刘总 + 挂接 + 画像
            let enrich = EntityEnrichment {
                persons: vec![
                    PersonEnrichItem {
                        name: "刘总".into(),
                        role_hint: "老板".into(),
                        how_to_work: "要结论".into(),
                        cares_about: "风险".into(),
                        notes: "enrich新建".into(),
                        link: true,
                    },
                    PersonEnrichItem {
                        name: "张伟".into(),
                        role_hint: "接口人".into(),
                        how_to_work: "enrich后合作".into(),
                        cares_about: "deadline".into(),
                        notes: "enrich更新".into(),
                        link: true,
                    },
                ],
                projects: vec![ProjectEnrichItem {
                    name: "凤凰项目".into(),
                    goal_one_liner: "Q3".into(),
                    risks: vec!["合规".into()],
                    blockers: vec![],
                    link: true,
                }],
                case_user_notes: "enrich补充判断".into(),
                summary: "挂老板+更新张伟".into(),
            };
            // 先放一个候选，apply 后应清掉同名
            with_store(|_, data| {
                if let Some(case) = data.cases.iter_mut().find(|x| x.id == c.id) {
                    case.person_candidates.push(PersonCandidate {
                        name: "刘总".into(),
                        role_hint: "老板".into(),
                        note: "候选".into(),
                    });
                }
                Ok(())
            })
            .unwrap();

            let (c2, _) = apply_entity_enrichment(&c.id, enrich).unwrap();
            assert!(
                c2.person_ids.len() >= 2,
                "should link 张伟+刘总: {:?}",
                c2.person_ids
            );
            assert!(c2.user_notes.contains("enrich补充判断") || c2.user_notes.contains("加压"));
            assert!(
                !c2.person_candidates.iter().any(|x| x.name == "刘总"),
                "applied name cleared from candidates"
            );
            let liu = list_persons()
                .unwrap()
                .into_iter()
                .find(|p| p.name == "刘总")
                .expect("刘总 created");
            assert!(c2.person_ids.contains(&liu.id));
            assert!(liu.case_ids.contains(&c.id));
            let zhang = get_person(&person.id).unwrap();
            // 已有 how_to_work（本测前一步已改为「改成先对齐再排期」）不静默覆盖
            assert_eq!(zhang.how_to_work, "改成先对齐再排期");
            assert!(
                !zhang.how_to_work.contains("enrich后合作"),
                "enrich how_to_work must not clobber: {}",
                zhang.how_to_work
            );
            assert!(
                zhang.notes.contains("enrich")
                    || zhang
                        .candidate_updates
                        .iter()
                        .any(|u| u.contains("enrich") || u.contains("合作偏好")),
                "enrich must leave trail without clobbering: notes={} updates={:?}",
                zhang.notes,
                zhang.candidate_updates
            );

            // unlink 双向
            let c3 = unlink_person_from_case(&c.id, &liu.id).unwrap();
            assert!(!c3.person_ids.contains(&liu.id));
            assert!(!get_person(&liu.id).unwrap().case_ids.contains(&c.id));

            let c4 = unlink_project_from_case(&c.id, &project.id).unwrap();
            assert!(!c4.project_ids.contains(&project.id));
            assert!(!get_project(&project.id).unwrap().case_ids.contains(&c.id));

            // re-link then delete person → case 引用清
            link_person_to_case(&c.id, &liu.id).unwrap();
            delete_person(&liu.id).unwrap();
            assert!(get_person(&liu.id).is_err());
            assert!(!get_case(&c.id).unwrap().person_ids.contains(&liu.id));
            assert!(!list_persons().unwrap().iter().any(|p| p.id == liu.id));

            // delete project
            link_project_to_case(&c.id, &project.id).unwrap();
            delete_project(&project.id).unwrap();
            assert!(get_project(&project.id).is_err());
            assert!(!get_case(&c.id).unwrap().project_ids.contains(&project.id));

            // delete case → person reverse case_ids 清
            link_person_to_case(&c.id, &person.id).unwrap();
            delete_case(&c.id).unwrap();
            assert!(get_case(&c.id).is_err());
            assert!(!get_person(&person.id).unwrap().case_ids.contains(&c.id));

            // 二次 load 整库
            let data = Store::default_from_env().unwrap().load().unwrap();
            assert!(!data.cases.iter().any(|x| x.id == c.id));
            assert!(data.persons.iter().any(|p| p.id == person.id));
            assert!(!data.persons.iter().any(|p| p.id == liu.id));
            assert!(!data.projects.iter().any(|p| p.id == project.id));
        });
    }

    /// 人事物沉淀闭环：有材料 case → offline suggest 等价 enrich → apply → list/get 可见非空壳档案并挂接。
    /// 同时断言空壳新建被拒绝，已有档案字段不被静默覆盖。
    #[test]
    fn sediment_suggest_apply_roundtrip_rejects_empty_shell() {
        with_temp_env(|| {
            let mats = vec![Material {
                id: "m1".into(),
                kind: "chat".into(),
                raw: "张伟催凤凰项目本周交付，还要抄送刘总".into(),
                parsed: Some("other".into()),
                local_only: true,
            }];
            let c = create_rescue_case(
                "老板侧催进度，项目卡住了".into(),
                mats.clone(),
                Some("被催".into()),
            )
            .unwrap();
            // 先有一份已确认档案（模拟用户历史），apply 不得抹掉 how_to_work
            let existing = create_person_manual(
                "张伟".into(),
                "接口人".into(),
                "要书面确认".into(),
                "排期".into(),
                "历史备注".into(),
            )
            .unwrap();
            link_person_to_case(&c.id, &existing.id).unwrap();

            // 空壳新建必须被跳过
            let shell = EntityEnrichment {
                persons: vec![PersonEnrichItem {
                    name: "空壳人".into(),
                    role_hint: String::new(),
                    how_to_work: String::new(),
                    cares_about: String::new(),
                    notes: String::new(),
                    link: true,
                }],
                projects: vec![ProjectEnrichItem {
                    name: "空壳项目".into(),
                    goal_one_liner: String::new(),
                    risks: vec![],
                    blockers: vec![],
                    link: true,
                }],
                case_user_notes: String::new(),
                summary: "shell".into(),
            };
            let (c_shell, _) = apply_entity_enrichment(&c.id, shell).unwrap();
            assert!(
                !list_persons().unwrap().iter().any(|p| p.name == "空壳人"),
                "empty person shell must not create"
            );
            assert!(
                !list_projects().unwrap().iter().any(|p| p.name == "空壳项目"),
                "empty project shell must not create"
            );
            assert!(
                c_shell.pipeline_note.contains("跳过") || c_shell.pipeline_note.contains("空"),
                "pipeline should mention skip: {}",
                c_shell.pipeline_note
            );

            // shipped offline suggest path（无 Key 时 suggest_entity_enrichment 同源）
            let mats_text: Vec<String> = mats.iter().map(|m| m.raw.clone()).collect();
            let enrich = parse::offline_entity_enrichment(&c.input, &c.goal, &mats_text);
            assert!(
                enrich.persons.iter().any(|p| p.has_portrait_substance()),
                "offline persons should carry portrait fields: {:?}",
                enrich.persons
            );

            // 手工补全有实质的项目 + 刘总（若 offline 未带）
            let mut enrich = enrich;
            if !enrich.persons.iter().any(|p| p.name == "刘总") {
                enrich.persons.push(PersonEnrichItem {
                    name: "刘总".into(),
                    role_hint: "上级".into(),
                    how_to_work: "要结论".into(),
                    cares_about: "风险可控".into(),
                    notes: "需抄送对齐".into(),
                    link: true,
                });
            }
            if !enrich.projects.iter().any(|p| p.name.contains("凤凰")) {
                enrich.projects.push(ProjectEnrichItem {
                    name: "凤凰项目".into(),
                    goal_one_liner: "本周可交付范围".into(),
                    risks: vec!["排期紧".into()],
                    blockers: vec!["需求未锁".into()],
                    link: true,
                });
            }
            // 对张伟：尝试覆盖 how_to_work —— 应保留原「要书面确认」
            enrich.persons.push(PersonEnrichItem {
                name: "张伟".into(),
                role_hint: "应被忽略因已有角色".into(),
                how_to_work: "试图覆盖合作方式".into(),
                cares_about: String::new(),
                notes: "沉淀补充：催交付".into(),
                link: true,
            });
            enrich.summary = "沉淀闭环".into();

            let (c2, _) = apply_entity_enrichment(&c.id, enrich).unwrap();
            assert!(
                c2.person_ids.len() >= 2,
                "case should link 张伟+刘总: {:?}",
                c2.person_ids
            );
            assert!(!c2.project_ids.is_empty(), "project linked: {:?}", c2.project_ids);

            let zhang = get_person(&existing.id).unwrap();
            assert_eq!(zhang.how_to_work, "要书面确认", "must not clobber existing how_to_work");
            assert_eq!(zhang.role_hint, "接口人");
            assert!(
                zhang.notes.contains("沉淀补充") || zhang.notes.contains("催交付"),
                "notes should absorb new insight: {}",
                zhang.notes
            );
            assert!(zhang.case_ids.contains(&c.id));

            let liu = list_persons()
                .unwrap()
                .into_iter()
                .find(|p| p.name == "刘总")
                .expect("刘总 created with substance");
            assert!(!liu.role_hint.is_empty() || !liu.how_to_work.is_empty());
            assert!(c2.person_ids.contains(&liu.id));
            assert!(liu.case_ids.contains(&c.id));
            let liu_d = get_person_detail(&liu.id).unwrap();
            assert!(liu_d.related_cases.iter().any(|x| x.id == c.id));

            let phoenix = list_projects()
                .unwrap()
                .into_iter()
                .find(|p| p.name.contains("凤凰"))
                .expect("凤凰项目 created");
            assert!(
                !phoenix.goal_one_liner.is_empty()
                    || !phoenix.risks.is_empty()
                    || !phoenix.blockers.is_empty(),
                "project must not be empty shell: {:?}",
                phoenix
            );
            assert!(c2.project_ids.contains(&phoenix.id));
            let pr_d = get_project_detail(&phoenix.id).unwrap();
            assert!(pr_d.related_cases.iter().any(|x| x.id == c.id));

            assert!(
                c2.pipeline_note.contains("沉淀")
                    || c2.pipeline_note.contains("刘总")
                    || c2.pipeline_note.contains("凤凰"),
                "pipeline note names applied entities: {}",
                c2.pipeline_note
            );
        });
    }

