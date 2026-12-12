import { useState } from "react";
import type { ChangeQuiz, QuizEvidence } from "@diffkin/protocol";

export type QuizScore = { correct: number; graded: number; unsure: number; disputed: number };
const unsureChoice = 4;
const letters = ["A", "B", "C", "D"];

export function QuizSheet({
  quiz,
  evidence,
  generating,
  onGenerate,
  onScore,
}: {
  quiz: ChangeQuiz;
  evidence: QuizEvidence[];
  generating: boolean;
  onGenerate: () => void;
  onScore?: (score: QuizScore | null) => void;
}) {
  const { questions } = quiz;
  const [answers, setAnswers] = useState<(number | null)[]>(() => questions.map(() => null));
  const [page, setPage] = useState(0);
  const [submitted, setSubmitted] = useState(false);
  const [disputed, setDisputed] = useState(new Set<number>());
  const [mistakes, setMistakes] = useState(false);
  function grade(excluded: Set<number>): QuizScore {
    return {
      correct: questions.filter((q, i) => !excluded.has(i) && q.correctIndex === answers[i]).length,
      graded: questions.length - excluded.size,
      unsure: answers.filter((choice, i) => !excluded.has(i) && choice === unsureChoice).length,
      disputed: excluded.size,
    };
  }
  const question = questions[page];
  function retry() {
    setAnswers(questions.map(() => null));
    setPage(0);
    setSubmitted(false);
    setMistakes(false);
    onScore?.(null);
  }
  if (submitted) {
    const score = grade(disputed);
    return (
      <section aria-label="测验结果" className="quiz-results">
        <h3>
          {score.graded
            ? "答对 " + score.correct + " / " + score.graded + " 题"
            : "全部题目有争议，未评分"}
        </h3>
        <p>
          不确定 {score.unsure} · 争议 {score.disputed} · 建议回看 {score.graded - score.correct}
        </p>
        <button aria-pressed={mistakes} onClick={() => setMistakes(!mistakes)}>
          {mistakes ? "查看全部题目" : "只看错题和不确定"}
        </button>
        {mistakes && score.graded === score.correct && <p>没有需要回看的计分题。</p>}
        {questions.map((q, i) => {
          const choice = answers[i]!;
          const excluded = disputed.has(i);
          if (mistakes && (excluded || choice === q.correctIndex)) return null;
          return (
            <article key={q.prompt}>
              <h4>
                第 {i + 1} 题 ·{" "}
                {excluded
                  ? "有争议，未计分"
                  : choice === unsureChoice
                    ? "不确定"
                    : choice === q.correctIndex
                      ? "答对"
                      : "答错"}
              </h4>
              <p>{q.prompt}</p>
              {choice !== unsureChoice && choice !== q.correctIndex && (
                <p>
                  你的选择 {letters[choice]} · {q.choices[choice]}
                </p>
              )}
              <p>
                <strong>模型参考答案 {letters[q.correctIndex]}</strong> ·{" "}
                {q.choices[q.correctIndex]}
              </p>
              <p>{q.explanation}</p>
              {q.evidenceIds.map((id) => {
                const source = evidence[id - 1];
                return (
                  <details key={id}>
                    <summary>
                      核对源码 · {source.path} · 片段 {id}
                    </summary>
                    <pre>{source.diff}</pre>
                  </details>
                );
              })}
              <button
                aria-pressed={excluded}
                onClick={() => {
                  const next = new Set(disputed);
                  if (excluded) next.delete(i);
                  else next.add(i);
                  setDisputed(next);
                  onScore?.(grade(next));
                }}
              >
                {excluded ? "撤销争议" : "题目有误"}
              </button>
            </article>
          );
        })}
        <div className="explanation-actions">
          <button disabled={generating} onClick={retry}>
            重答这套题
          </button>
          <button disabled={generating} onClick={onGenerate}>
            {generating ? "正在出题…" : "重新出题"}
          </button>
        </div>
      </section>
    );
  }
  return (
    <section className="quiz-sheet" aria-label="答题">
      <p aria-live="polite">
        第 {page + 1} / {questions.length} 题 · 单选
      </p>
      <fieldset key={page}>
        <legend>{question.prompt}</legend>
        {[...question.choices, "我不确定"].map((text, i) => (
          <label key={i} className="quiz-choice">
            <input
              type="radio"
              name="quiz-choice"
              checked={answers[page] === i}
              onChange={() =>
                setAnswers((previous) =>
                  previous.map((value, index) => (index === page ? i : value)),
                )
              }
            />
            <span>{i === unsureChoice ? text : letters[i] + " · " + text}</span>
          </label>
        ))}
      </fieldset>
      <div className="explanation-actions">
        <button disabled={page === 0} onClick={() => setPage(page - 1)}>
          上一题
        </button>
        {page + 1 < questions.length ? (
          <button
            className="primary"
            disabled={answers[page] === null}
            onClick={() => setPage(page + 1)}
          >
            下一题
          </button>
        ) : (
          <button
            className="primary"
            disabled={answers.some((choice) => choice === null)}
            onClick={() => {
              setSubmitted(true);
              onScore?.(grade(disputed));
            }}
          >
            交卷评分
          </button>
        )}
      </div>
    </section>
  );
}
