use crate::{internal, request_file, Shared};
use diffkin_domain::{
    ExplanationRequest, ExplanationResult, PreparedExplanation, PreparedQuiz, QuizRequest,
    QuizResult, RepositoryError,
};
use std::{
    collections::VecDeque,
    sync::{
        atomic::{AtomicBool, AtomicU64, Ordering},
        Arc, Mutex,
    },
};
use tauri::State;

fn emit(channel: &tauri::ipc::Channel<serde_json::Value>) -> impl Fn(serde_json::Value) + '_ {
    move |event| {
        let _ = channel.send(event);
    }
}

#[derive(Default)]
pub struct Explanations {
    next: AtomicU64,
    previews: Mutex<VecDeque<PreparedExplanation>>,
    quizzes: Mutex<VecDeque<PreparedQuiz>>,
    brief_cache: Mutex<diffkin_explanation::brief::BriefCache>,
    brief: Mutex<Option<Arc<diffkin_explanation::brief::PreparedBrief>>>,
    gate: Arc<Mutex<()>>,
}

#[tauri::command]
pub async fn explanation_prepare(
    comparison_id: String,
    file_id: String,
    event_id: Option<String>,
    raw_start: Option<usize>,
    job_id: String,
    state: State<'_, Shared>,
    explanations: State<'_, Explanations>,
) -> Result<PreparedExplanation, RepositoryError> {
    let file = request_file(comparison_id.clone(), file_id, job_id, state).await?;
    let context =
        diffkin_explanation::context(&comparison_id, &file, event_id.as_deref(), raw_start)?;
    let prepared = PreparedExplanation {
        id: explanations
            .next
            .fetch_add(1, Ordering::Relaxed)
            .to_string(),
        context,
        tools: diffkin_explanation::tools(),
    };
    let mut previews = explanations.previews.lock().unwrap();
    if previews.len() == 8 {
        previews.pop_front();
    }
    previews.push_back(prepared.clone());
    Ok(prepared)
}

#[tauri::command]
pub async fn explanation_run(
    progress: tauri::ipc::Channel<serde_json::Value>,
    request: ExplanationRequest,
    job_id: String,
    state: State<'_, Shared>,
    explanations: State<'_, Explanations>,
) -> Result<ExplanationResult, RepositoryError> {
    let prepared = explanations
        .previews
        .lock()
        .unwrap()
        .iter()
        .find(|p| p.id == request.prepared_id)
        .cloned()
        .ok_or_else(|| RepositoryError::Stale {
            message: "解释预览已过期，请关闭面板后重新打开".into(),
        })?;
    run_model_job(
        state.inner(),
        explanations.gate.clone(),
        job_id,
        move |token| {
            diffkin_explanation::explain_with_progress(prepared, &request, token, &emit(&progress))
        },
    )
    .await
}

#[tauri::command]
pub async fn quiz_prepare(
    comparison_id: String,
    file_id: String,
    raw_start: Option<usize>,
    job_id: String,
    state: State<'_, Shared>,
    explanations: State<'_, Explanations>,
) -> Result<PreparedQuiz, RepositoryError> {
    let file = request_file(comparison_id, file_id, job_id, state).await?;
    let mut builder = diffkin_explanation::quiz::QuizBuilder::default();
    builder.add_file(&file, raw_start)?;
    let id = explanations
        .next
        .fetch_add(1, Ordering::Relaxed)
        .to_string();
    let prepared = builder.finish(id, diffkin_explanation::tools())?;
    store_quiz(&explanations, &prepared);
    Ok(prepared)
}

fn store_quiz(explanations: &Explanations, prepared: &PreparedQuiz) {
    let mut quizzes = explanations.quizzes.lock().unwrap();
    if quizzes.len() == 8 {
        quizzes.pop_front();
    }
    quizzes.push_back(prepared.clone());
}

fn read_frozen(
    worker: &Shared,
    id: &str,
    file_id: &str,
    token: &AtomicBool,
) -> Result<Arc<diffkin_domain::FileAnalysis>, RepositoryError> {
    crate::check_cancel(token)?;
    let snapshot = worker.snapshot(id)?;
    if let Some(hit) = worker.cached(id, file_id) {
        return Ok(hit);
    }
    let _permit = crate::permit(&worker.analysis_gate, token)?;
    let result = diffkin_application::analyze_file(snapshot.read_file(file_id)?, token)?;
    crate::check_cancel(token)?;
    Ok(worker.remember(id.to_owned(), file_id.to_owned(), result))
}

#[tauri::command]
pub async fn review_quiz_prepare(
    sources: Vec<diffkin_domain::ReviewQuizSource>,
    job_id: String,
    state: State<'_, Shared>,
    explanations: State<'_, Explanations>,
) -> Result<PreparedQuiz, RepositoryError> {
    let runtime = state.inner().clone();
    let worker = runtime.clone();
    let token = runtime.begin(&job_id)?;
    let result = tauri::async_runtime::spawn_blocking(move || {
        diffkin_explanation::quiz::prepare_review(
            &sources,
            |source| read_frozen(&worker, &source.snapshot_id, &source.file_id, &token),
            &token,
        )
    })
    .await
    .map_err(internal);
    runtime.finish(&job_id);
    let prepared = result??;
    store_quiz(&explanations, &prepared);
    Ok(prepared)
}

#[tauri::command]
pub async fn quiz_generate(
    progress: tauri::ipc::Channel<serde_json::Value>,
    request: QuizRequest,
    job_id: String,
    state: State<'_, Shared>,
    explanations: State<'_, Explanations>,
) -> Result<QuizResult, RepositoryError> {
    let prepared = explanations
        .quizzes
        .lock()
        .unwrap()
        .iter()
        .find(|p| p.id == request.prepared_id)
        .cloned()
        .ok_or_else(|| RepositoryError::Stale {
            message: "测验预览已过期，请重新选择范围".into(),
        })?;
    run_model_job(
        state.inner(),
        explanations.gate.clone(),
        job_id,
        move |token| {
            diffkin_explanation::quiz::generate_quiz_with_progress(
                prepared,
                &request,
                token,
                &emit(&progress),
            )
        },
    )
    .await
}

async fn run_model_job<T: Send + 'static>(
    runtime: &Shared,
    gate: Arc<Mutex<()>>,
    job_id: String,
    work: impl FnOnce(&AtomicBool) -> Result<T, RepositoryError> + Send + 'static,
) -> Result<T, RepositoryError> {
    let token = runtime.begin(&job_id)?;
    let result = tauri::async_runtime::spawn_blocking(move || {
        let _permit = crate::permit(&gate, &token)?;
        work(&token)
    })
    .await
    .map_err(internal);
    runtime.finish(&job_id);
    result?
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn overview_run(
    progress: tauri::ipc::Channel<serde_json::Value>,
    connection: diffkin_domain::LocalApiConnection,
    model: String,
    prompt_template: String,
    context: diffkin_domain::OverviewContext,
    job_id: String,
    state: State<'_, Shared>,
    explanations: State<'_, Explanations>,
) -> Result<diffkin_domain::OverviewAnswer, RepositoryError> {
    run_model_job(
        state.inner(),
        explanations.gate.clone(),
        job_id,
        move |token| {
            diffkin_explanation::overview_with_progress(
                &connection,
                &model,
                &prompt_template,
                context,
                token,
                &emit(&progress),
            )
        },
    )
    .await
}

#[tauri::command]
pub async fn brief_prepare(
    options: diffkin_domain::BriefOptions,
    job_id: String,
    state: State<'_, Shared>,
    explanations: State<'_, Explanations>,
) -> Result<diffkin_domain::BriefPreview, RepositoryError> {
    let runtime = state.inner().clone();
    let worker = runtime.clone();
    let token = runtime.begin(&job_id)?;
    let result = tauri::async_runtime::spawn_blocking(move || {
        diffkin_explanation::brief::prepare(
            options,
            |source| read_frozen(&worker, &source.snapshot_id, &source.file_id, &token),
            &token,
        )
    })
    .await
    .map_err(internal);
    runtime.finish(&job_id);
    let mut prepared = result??;
    explanations
        .brief_cache
        .lock()
        .unwrap()
        .restore(&mut prepared, |id| {
            Ok(runtime.snapshot(id)?.manifest(0, 0).repository)
        })?;
    let preview = prepared.preview.clone();
    *explanations.brief.lock().unwrap() = Some(Arc::new(prepared));
    Ok(preview)
}

#[tauri::command]
pub async fn brief_run(
    progress: tauri::ipc::Channel<serde_json::Value>,
    request: diffkin_domain::BriefRequest,
    job_id: String,
    state: State<'_, Shared>,
    explanations: State<'_, Explanations>,
) -> Result<diffkin_domain::BriefAnswer, RepositoryError> {
    let prepared = explanations
        .brief
        .lock()
        .unwrap()
        .clone()
        .filter(|item| item.preview.id == request.prepared_id)
        .ok_or_else(|| RepositoryError::Stale {
            message: "速览预览已过期，请重新准备".into(),
        })?;
    let active = prepared.clone();
    let index = request.batch as usize;
    let answer = run_model_job(
        state.inner(),
        explanations.gate.clone(),
        job_id,
        move |token| {
            diffkin_explanation::brief::run_with_progress(&prepared, &request, token, &|event| {
                let _ = progress.send(event);
            })
        },
    )
    .await?;
    explanations
        .brief_cache
        .lock()
        .unwrap()
        .remember(&active, index, &answer);
    Ok(answer)
}

#[tauri::command]
pub fn brief_cache_clear(explanations: State<'_, Explanations>) {
    *explanations.brief_cache.lock().unwrap() = Default::default();
}

#[tauri::command]
pub fn brief_rollup(
    prepared_id: String,
    explanations: State<'_, Explanations>,
) -> Result<diffkin_domain::BriefPreview, RepositoryError> {
    let mut active = explanations.brief.lock().unwrap();
    let next = active
        .as_ref()
        .filter(|p| p.preview.id == prepared_id)
        .ok_or_else(|| RepositoryError::Stale {
            message: "请重新准备速览".into(),
        })?
        .rollup()?;
    let preview = next.preview.clone();
    *active = Some(Arc::new(next));
    Ok(preview)
}

#[tauri::command]
pub async fn overview_references(
    sources: Vec<diffkin_domain::BriefSource>,
    state: State<'_, Shared>,
) -> Result<std::collections::BTreeMap<String, Vec<serde_json::Value>>, RepositoryError> {
    let worker = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let token = AtomicBool::new(false);
        diffkin_explanation::brief::references(
            &sources,
            |source| read_frozen(&worker, &source.snapshot_id, &source.file_id, &token),
            &token,
        )
    })
    .await
    .map_err(internal)?
}
