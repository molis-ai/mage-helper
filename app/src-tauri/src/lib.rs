mod calendar;
mod commands;
mod llm;
mod secrets;
mod state;

use state::AppState;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .manage(AppState::new())
        .invoke_handler(tauri::generate_handler![
            commands::get_upcoming_events,
            commands::prepare_meeting,
            commands::chat_stream,
            commands::save_api_key,
            commands::delete_api_key,
            commands::list_providers,
            commands::test_api_key,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
