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

export const explanationClient = {
  briefPrepare: (options: BriefOptions, jobId: string): Promise<BriefPreview> =>
    invoke("brief_prepare", { options, jobId }),
  briefRun: (
    request: BriefRequest,
    jobId: string,
    onProgress: (event: { delta?: string; cached?: number }) => void,
  ): Promise<BriefAnswer> => {
    const progress = new Channel<{ delta?: string; cached?: number }>();
    progress.onmessage = onProgress;
    return invoke("brief_run", { request, jobId, progress });
  },
  prepare: (
    comparisonId: string,
    fileId: string,
    eventId: string | null,
    rawStart: number | null,
    jobId: string,
  ): Promise<PreparedExplanation> =>
    invoke("explanation_prepare", { comparisonId, fileId, eventId, rawStart, jobId }),
  run: (request: ExplanationRequest, jobId: string): Promise<ExplanationResult> =>
    invoke("explanation_run", { request, jobId }),
  prepareReviewQuiz: (sources: ReviewQuizSource[], jobId: string): Promise<PreparedQuiz> =>
    invoke("review_quiz_prepare", { sources, jobId }),
  prepareQuiz: (
    comparisonId: string,
    fileId: string,
    rawStart: number | null,
    jobId: string,
  ): Promise<PreparedQuiz> => invoke("quiz_prepare", { comparisonId, fileId, rawStart, jobId }),
  generateQuiz: (request: QuizRequest, jobId: string): Promise<QuizResult> =>
    invoke("quiz_generate", { request, jobId }),
  overview: (
    connection: LocalApiConnection,
    model: string,
    promptTemplate: string,
    context: OverviewContext,
    jobId: string,
  ): Promise<OverviewAnswer> =>
    invoke("overview_run", { connection, model, promptTemplate, context, jobId }),
  cancel: (jobId: string): Promise<void> => invoke("cancel_job", { jobId }),
};
