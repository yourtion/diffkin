import { Channel, invoke } from "@tauri-apps/api/core";
import type {
  BriefOptions,
  BriefPreview,
  BriefRequest,
  BriefAnswer,
  ExplanationRequest,
  OverviewContext,
  OverviewAnswer,
  LocalApiConnection,
  ExplanationResult,
  PreparedExplanation,
  ReviewQuizSource,
  PreparedQuiz,
  QuizResult,
  QuizRequest,
} from "@diffkin/protocol";

export type ModelProgress = {
  delta?: string;
  received?: number;
  cached?: number;
  inputTokens?: number;
  outputTokens?: number;
};
type Listener = (event: ModelProgress) => void;
function channel(onProgress: Listener) {
  const progress = new Channel<ModelProgress>();
  progress.onmessage = onProgress;
  return progress;
}

export const explanationClient = {
  rollup: (preparedId: string) => invoke<BriefPreview>("brief_rollup", { preparedId }),
  clearBriefCache: () => invoke<void>("brief_cache_clear"),
  briefPrepare: (options: BriefOptions, jobId: string): Promise<BriefPreview> =>
    invoke("brief_prepare", { options, jobId }),
  briefRun: (request: BriefRequest, jobId: string, onProgress: Listener): Promise<BriefAnswer> => {
    return invoke("brief_run", { request, jobId, progress: channel(onProgress) });
  },
  prepare: (
    comparisonId: string,
    fileId: string,
    eventId: string | null,
    rawStart: number | null,
    jobId: string,
  ): Promise<PreparedExplanation> =>
    invoke("explanation_prepare", { comparisonId, fileId, eventId, rawStart, jobId }),
  run: (
    request: ExplanationRequest,
    jobId: string,
    onProgress: Listener,
  ): Promise<ExplanationResult> =>
    invoke("explanation_run", { request, jobId, progress: channel(onProgress) }),
  prepareReviewQuiz: (sources: ReviewQuizSource[], jobId: string): Promise<PreparedQuiz> =>
    invoke("review_quiz_prepare", { sources, jobId }),
  prepareQuiz: (
    comparisonId: string,
    fileId: string,
    rawStart: number | null,
    jobId: string,
  ): Promise<PreparedQuiz> => invoke("quiz_prepare", { comparisonId, fileId, rawStart, jobId }),
  generateQuiz: (request: QuizRequest, jobId: string, onProgress: Listener): Promise<QuizResult> =>
    invoke("quiz_generate", { request, jobId, progress: channel(onProgress) }),
  overview: (
    connection: LocalApiConnection,
    model: string,
    promptTemplate: string,
    context: OverviewContext,
    jobId: string,
    onProgress: Listener,
  ): Promise<OverviewAnswer> =>
    invoke("overview_run", {
      connection,
      model,
      promptTemplate,
      context,
      jobId,
      progress: channel(onProgress),
    }),
  cancel: (jobId: string): Promise<void> => invoke("cancel_job", { jobId }),
};
