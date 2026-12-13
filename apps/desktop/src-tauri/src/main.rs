#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
#[cfg(feature = "native-benchmark")]
mod benchmark;
mod brief_rules;
mod credential_commands;
mod explanation_commands;
mod navigation_commands;
mod runtime;
mod settings_commands;
mod validation_commands;
mod workspace_commands;

use diffkin_domain::{
    ComparisonManifest, ComparisonSpec, FileAnalysis, FrozenFile, RepositoryError,
};
use runtime::{check_cancel, permit, Runtime, Snapshot};
use std::sync::Arc;
use tauri::{Manager, State};

type Shared = Arc<Runtime>;
fn internal(error: impl std::fmt::Display) -> RepositoryError {
    RepositoryError::IoFailure {
        message: error.to_string(),
    }
}

#[tauri::command]
async fn open_comparison(
    spec: ComparisonSpec,
    job_id: String,
    app: tauri::AppHandle,
    state: State<'_, Shared>,
) -> Result<ComparisonManifest, RepositoryError> {
    let runtime = state.inner().clone();
    let disk_root = app
        .path()
        .app_cache_dir()
        .map_err(internal)?
        .join("frozen-comparisons");
    let token = runtime.begin(&job_id)?;
    let worker = runtime.clone();
    let result = tauri::async_runtime::spawn_blocking(move || {
        let _permit = permit(&worker.capture_gate, &token)?;
        check_cancel(&token)?;
        let snapshot = match diffkin_application::repository::capture_interactive(&spec, &token) {
            Ok(snapshot) => Snapshot::Memory(Arc::new(snapshot)),
            Err(RepositoryError::BudgetExceeded { .. })
                if spec.mode == diffkin_domain::CompareMode::Commits =>
            {
                Snapshot::Disk(Box::new(diffkin_application::capture_large_commits(
                    &spec, &disk_root, &token,
                )?))
            }
            Err(error) => return Err(error),
        };
        check_cancel(&token)?;
        let manifest = snapshot.manifest(0, 200);
        worker.install_comparison(snapshot);
        Ok(manifest)
    })
    .await
    .map_err(internal);
    runtime.finish(&job_id);
    result?
}

#[tauri::command]
fn list_changes(
    id: String,
    offset: usize,
    limit: usize,
    state: State<'_, Shared>,
) -> Result<ComparisonManifest, RepositoryError> {
    Ok(state.snapshot(&id)?.manifest(offset, limit.min(200)))
}

#[tauri::command]
fn list_change_catalog(
    id: String,
    state: State<'_, Shared>,
) -> Result<ComparisonManifest, RepositoryError> {
    Ok(state.snapshot(&id)?.manifest(0, usize::MAX))
}

#[tauri::command]
async fn review_page(
    id: String,
    offset: u32,
    job_id: String,
    state: State<'_, Shared>,
) -> Result<diffkin_domain::ReviewPage, RepositoryError> {
    use diffkin_application::review;
    let runtime = state.inner().clone();
    let snapshot = runtime.snapshot(&id)?;
    let token = runtime.begin(&job_id)?;
    let worker = runtime.clone();
    let result = tauri::async_runtime::spawn_blocking(move || {
        let _permit = permit(&worker.analysis_gate, &token)?;
        review::page(
            snapshot.manifest(offset as usize, review::PAGE_SIZE),
            offset,
            |file_id| snapshot.read_file(file_id),
            &token,
        )
    })
    .await
    .map_err(internal);
    runtime.finish(&job_id);
    result?
}

#[tauri::command]
async fn preview_file(
    id: String,
    file_id: String,
    state: State<'_, Shared>,
) -> Result<FrozenFile, RepositoryError> {
    let snapshot = state.snapshot(&id)?;
    tauri::async_runtime::spawn_blocking(move || snapshot.read_file(&file_id))
        .await
        .map_err(internal)?
}

#[tauri::command]
async fn request_file(
    id: String,
    file_id: String,
    job_id: String,
    state: State<'_, Shared>,
) -> Result<Arc<FileAnalysis>, RepositoryError> {
    let runtime = state.inner().clone();
    let snapshot = runtime.snapshot(&id)?;
    if let Some(result) = runtime.cached(&id, &file_id) {
        return Ok(result);
    }
    let token = runtime.begin(&job_id)?;
    let worker = runtime.clone();
    let result = tauri::async_runtime::spawn_blocking(move || {
        let _permit = permit(&worker.analysis_gate, &token)?;
        check_cancel(&token)?;
        let file = snapshot.read_file(&file_id)?;
        let result = diffkin_application::analyze_file(file, &token)?;
        check_cancel(&token)?;
        Ok(worker.remember(id, file_id, result))
    })
    .await
    .map_err(internal);
    runtime.finish(&job_id);
    result?
}

#[tauri::command]
fn cancel_job(job_id: String, state: State<'_, Shared>) {
    state.cancel(&job_id);
}

fn main() {
    let quitting = Arc::new(std::sync::atomic::AtomicBool::new(false));
    let application = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(Arc::new(Runtime::default()))
        .manage(explanation_commands::Explanations::default())
        .manage(Arc::new(workspace_commands::WorkspaceRuntime::default()))
        .manage(Arc::new(validation_commands::ValidationRuntime::default()))
        .setup(|app| {
            diffkin_explanation::credentials::init(app.path().app_data_dir()?);
            validation_commands::recover(app.handle());
            Ok(())
        })
        .on_page_load(|window, payload| {
            #[cfg(feature = "native-benchmark")]
            if payload.event() == tauri::webview::PageLoadEvent::Finished
                && std::env::var_os("DIFFKIN_BENCH_CONFIG").is_some()
            {
                let driver = if std::env::var_os("DIFFKIN_LIVE_REVIEW").is_some() {
                    include_str!("../../../../scripts/native-review.js")
                } else {
                    include_str!("../../../../scripts/native-benchmark.js")
                };
                let _ = window.eval(driver);
            }
            let _ = (window, payload);
        })
        .invoke_handler(tauri::generate_handler![
            #[cfg(feature = "native-benchmark")]
            benchmark::benchmark_control,
            credential_commands::ai_profiles,
            credential_commands::ai_profile_save,
            credential_commands::ai_profile_manage,
            settings_commands::preferences_load,
            settings_commands::preferences_save,
            navigation_commands::pick_repository_directory,
            navigation_commands::list_repository_refs,
            navigation_commands::branch_range,
            open_comparison,
            list_changes,
            list_change_catalog,
            review_page,
            preview_file,
            request_file,
            explanation_commands::explanation_prepare,
            explanation_commands::explanation_run,
            explanation_commands::overview_run,
            explanation_commands::brief_cache_clear,
            explanation_commands::brief_rollup,
            brief_rules::brief_rules,
            explanation_commands::overview_references,
            explanation_commands::brief_prepare,
            explanation_commands::brief_run,
            explanation_commands::review_quiz_prepare,
            explanation_commands::quiz_prepare,
            explanation_commands::quiz_generate,
            cancel_job,
            workspace_commands::workspace_list,
            workspace_commands::workspace_save,
            workspace_commands::workspace_capture,
            workspace_commands::workspace_restore,
            workspace_commands::workspace_basis,
            workspace_commands::workspace_review,
            workspace_commands::workspace_relation,
            workspace_commands::workspace_link_files,
            workspace_commands::workspace_export,
            validation_commands::validation_prepare,
            validation_commands::validation_run,
            validation_commands::validation_logs,
            validation_commands::validation_history,
            validation_commands::validation_plan,
            validation_commands::validation_result
        ])
        .build(tauri::generate_context!())
        .expect("failed to build Diffkin desktop");
    application.run(move |app, event| {
        if matches!(event, tauri::RunEvent::Exit) {
            app.state::<Shared>().release_snapshots();
        }
        if let tauri::RunEvent::ExitRequested { api, code, .. } = event {
            let runtime = app.state::<Shared>().inner().clone();
            runtime.shutdown();
            if runtime.has_active_jobs() {
                api.prevent_exit();
                if !quitting.swap(true, std::sync::atomic::Ordering::AcqRel) {
                    let handle = app.clone();
                    std::thread::spawn(move || {
                        // Wait for child process groups and frozen-capture workers to clean up.
                        while runtime.has_active_jobs() {
                            std::thread::sleep(std::time::Duration::from_millis(10));
                        }
                        handle.exit(code.unwrap_or(0));
                    });
                }
            }
        }
    });
}
