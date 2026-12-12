import { useState } from "react";
import { apiEndpoint, rememberApiConnection } from "../lib/local-ai";
import { savedPrompt, savePrompt } from "../lib/prompts";
import { ApiFields, useApiConnection } from "./ApiFields";
import { PromptEditor } from "./PromptEditor";

const tasks = {
  overview: "AI 综述",
  brief: "分批速览与风险",
  explain: "代码解释",
  quiz: "变更测验",
  mrQuiz: "跨文件自测",
} as const;

export function AiPreferences() {
  const connection = useApiConnection();
  const [saved, setSaved] = useState("");
  const [mode, setMode] = useState<keyof typeof tasks>("overview");
  const [template, setTemplate] = useState(() => savedPrompt(mode));
  return (
    <details className="ai-preferences">
      <summary>AI 服务与提示词</summary>
      <button
        type="button"
        onClick={() => {
          connection.changeAddress("https://ark.cn-beijing.volces.com/api/v3");
          connection.setModel("");
          setSaved("请填写方舟接入点 ID 作为模型名称，并输入该服务的 API 密钥。");
        }}
      >
        填入火山方舟北京区地址
      </button>
      <ApiFields connection={connection} disabled={false} />
      <button
        type="button"
        disabled={!apiEndpoint(connection.baseUrl.trim())}
        onClick={() => {
          const success = rememberApiConnection(connection.baseUrl.trim(), connection.model.trim());
          setSaved(success ? "API 设置已保存" : "未能保存 API 设置");
        }}
      >
        保存 API 设置
      </button>
      {saved && <output>{saved}</output>}
      <label>
        任务
        <select
          value={mode}
          onChange={(event) => {
            const selected = event.target.value as keyof typeof tasks;
            setMode(selected);
            setTemplate(savedPrompt(selected));
          }}
        >
          {Object.entries(tasks).map(([id, name]) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </select>
      </label>
      <PromptEditor
        mode={mode}
        value={template}
        onChange={(value) => {
          setTemplate(value);
          savePrompt(mode, value);
        }}
        disabled={false}
      />
    </details>
  );
}
