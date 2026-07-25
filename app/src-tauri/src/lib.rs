mod calendar;
mod commands;
mod domain;
mod im;
mod llm;
mod ocr;
mod secrets;
mod services;
mod smoke;
mod state;
mod store;

pub use smoke::{run_smoke, run_smoke_blocking, SmokeReport};
use state::AppState;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            Some(vec!["--autostart"]),
        ))
        .manage(AppState::new())
        .setup(|app| {
            // 系统托盘：显示主窗 / 退出（无图标时诚实降级，不阻断启动）
            #[cfg(desktop)]
            {
                use tauri::menu::{Menu, MenuItem};
                use tauri::tray::TrayIconBuilder;
                use tauri::Manager;
                if let Some(icon) = app.default_window_icon().cloned() {
                    let show_i =
                        MenuItem::with_id(app, "tray_show", "显示窗口", true, None::<&str>)?;
                    let quit_i = MenuItem::with_id(app, "tray_quit", "退出", true, None::<&str>)?;
                    let menu = Menu::with_items(app, &[&show_i, &quit_i])?;
                    let _tray = TrayIconBuilder::new()
                        .icon(icon)
                        .menu(&menu)
                        .tooltip("马哥的馊主意 · 职场参谋")
                        .on_menu_event(|app, event| match event.id.as_ref() {
                            "tray_show" => {
                                if let Some(w) = app.get_webview_window("main") {
                                    let _ = w.show();
                                    let _ = w.set_focus();
                                }
                            }
                            "tray_quit" => {
                                app.exit(0);
                            }
                            _ => {}
                        })
                        .build(app);
                    if let Err(e) = _tray {
                        eprintln!("tray setup degraded: {e}");
                    }
                } else {
                    eprintln!("tray setup degraded: no default window icon");
                }
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::get_upcoming_events,
            commands::calendar_list_range,
            commands::calendar_source_status,
            commands::calendar_create_event,
            commands::calendar_update_event,
            commands::calendar_delete_event,
            commands::calendar_save_token,
            commands::calendar_clear_token,
            commands::calendar_probe_source,
            commands::calendar_connect_guide,
            commands::calendar_connect_guides,
            commands::save_api_key,
            commands::delete_api_key,
            commands::list_providers,
            commands::test_api_key,
            commands::get_world,
            commands::save_world,
            commands::list_cases,
            commands::get_case,
            commands::upsert_case,
            commands::list_today_cases,
            commands::get_today_dashboard,
            commands::list_case_groups,
            commands::create_rescue_case,
            commands::set_case_idea_ref,
            commands::list_ideas_filtered,
            commands::list_favorite_idea_ids,
            commands::toggle_favorite_idea,
            commands::create_manual_case,
            commands::set_case_user_notes,
            commands::create_person_manual,
            commands::create_project_manual,
            commands::delete_person,
            commands::delete_project,
            commands::unlink_person_from_case,
            commands::unlink_project_from_case,
            commands::suggest_entity_enrichment,
            commands::apply_entity_enrichment,
            commands::analyze_case,
            commands::generate_advice,
            commands::rewrite_speech,
            commands::mark_case_sent,
            commands::revise_case_with_reply,
            commands::resolve_case,
            commands::delete_case,
            commands::abandon_case,
            commands::set_case_goal,
            commands::edit_case_speech,
            commands::restore_speech,
            commands::update_case_facts,
            commands::add_case_material,
            commands::list_egress_audits,
            commands::clear_egress_audits,
            commands::link_person_to_case,
            commands::link_project_to_case,
            commands::list_persons,
            commands::list_person_relations,
            commands::upsert_person_relation,
            commands::delete_person_relation,
            commands::get_person,
            commands::get_person_detail,
            commands::upsert_person,
            commands::apply_person_candidate,
            commands::build_share_card,
            commands::build_share_h5_link,
            commands::list_shares,
            commands::get_share,
            commands::update_share_text,
            commands::export_share_h5_payload,
            commands::case_followup_stream,
            commands::list_projects,
            commands::get_project,
            commands::get_project_detail,
            commands::ensure_project_for_case,
            commands::upsert_project,
            commands::cases_for_person,
            commands::cases_for_project,
            commands::list_ideas,
            commands::get_idea,
            commands::attach_meeting_case,
            commands::im_status,
            commands::im_set_enabled,
            commands::im_save_token,
            commands::im_clear_token,
            commands::im_ingest_forward,
            commands::im_ingest_telegram_json,
            commands::im_set_adapter,
            commands::im_save_feishu_creds,
            commands::im_ingest_feishu_json,
            commands::im_probe_feishu,
            commands::im_save_slack_creds,
            commands::im_ingest_slack_json,
            commands::im_probe_slack,
            commands::im_daemon_set,
            commands::im_daemon_status,
            commands::im_daemon_tick,
            commands::ocr_image_to_case,
            commands::export_app_data,
            commands::desktop_shell_status,
            commands::desktop_autostart_set,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
