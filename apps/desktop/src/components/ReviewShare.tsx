import { useState } from "react";
import { REVIEW_INDEX_VERSION, type ReviewRule } from "@diffkin/protocol";

type Report = {
  files: number;
  reviewed: number;
  incomplete: boolean;
  groups: Record<string, number>;
  pending: number;
  handled: number;
  issues: { file: number; rule: ReviewRule; afterLine: number | null }[];
};

// Positive list only. Never serialize an Entry, model answer or workspace object.
export function ReviewShare({ report, paths }: { report: Report; paths: string[] }) {
  const [includePaths, setIncludePaths] = useState(false);
  const [notice, setNotice] = useState("");
  const json = JSON.stringify(
    {
      version: 1,
      comprehension: {
        reviewIndexVersion: REVIEW_INDEX_VERSION,
        validation: "unlinked",
        ...report,
      },
    },
    null,
    2,
  );
  const markdown = [
    "### Diffkin 复核记录",
    "当前范围已审查 " +
      report.reviewed +
      "/" +
      report.files +
      " 个文件，已处理 " +
      report.handled +
      " 条提示，待复核 " +
      report.pending +
      " 条。",
    "验证未关联。" + (report.incomplete ? "存在未覆盖的内容。" : ""),
    Object.entries(report.groups)
      .filter(([, n]) => n)
      .map(([label, n]) => label + " " + n + " 块")
      .join(" · "),
    "确认有问题 " + report.issues.length + " 条",
    ...report.issues.map((issue) => {
      const path = paths[issue.file - 1];
      const safe =
        path && !/^(?:[a-z]:|[/\\~])|(?:^|[/\\])\.\.(?:[/\\]|$)|[\p{C}\p{Zl}\p{Zp}`]/iu.test(path);
      const label = "文件 " + issue.file + (includePaths && safe ? " · `" + path + "`" : "");
      return (
        "- " + issue.rule + " · " + label + (issue.afterLine ? " · 改后 L" + issue.afterLine : "")
      );
    }),
  ]
    .filter(Boolean)
    .join("\n");
  async function copy() {
    try {
      await navigator.clipboard.writeText(markdown);
      setNotice("已复制 MR 评论");
    } catch {
      setNotice("无法访问剪贴板，请手动复制预览内容。");
    }
  }
  function download() {
    const url = URL.createObjectURL(new Blob([json], { type: "application/json" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = "diffkin-review.json";
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  return (
    <details className="review-share">
      <summary>预览与分享复核记录</summary>
      <p>
        默认用当前范围内的文件编号。两种格式均排除源码、备注、意图、模型回答、测验和日志。只复制或下载，不会发布。
      </p>
      <label>
        <input
          type="checkbox"
          checked={includePaths}
          onChange={(e) => {
            setIncludePaths(e.target.checked);
            setNotice("");
          }}
        />
        在 Markdown 中附上相对路径
      </label>
      <pre aria-label="Markdown 预览">{markdown}</pre>
      <button onClick={() => void copy()}>复制 MR 评论</button>
      {notice && <output>{notice}</output>}
      <details>
        <summary>JSON 预览</summary>
        <pre aria-label="JSON 预览">{json}</pre>
        <button onClick={download}>导出复核 JSON</button>
      </details>
    </details>
  );
}
