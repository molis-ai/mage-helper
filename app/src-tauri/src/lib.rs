mod calendar;
mod commands;
mod domain;
mod im;
mod llm;
mod ocr;
mod secrets;
mod services;
mod state;
mod store;

use state::AppState;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .manage(AppState::new())
        .invoke_handler(tauri::generate_handler![
            commands::get_upcoming_events,
            commands::refresh_calendar_cache,
            commands::prepare_meeting,
            commands::chat_stream,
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
            commands::get_person,
            commands::get_person_detail,
            commands::upsert_person,
            commands::apply_person_candidate,
            commands::build_share_card,
            commands::list_shares,
            commands::get_share,
            commands::update_share_text,
            commands::export_share_h5_payload,
            commands::case_followup,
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
            commands::im_feishu_setup_hint,
            commands::ocr_image_to_case,
            commands::ocr_image_preview,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
