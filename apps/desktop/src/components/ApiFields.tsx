import { useState } from "react";
import { aiSettings, apiEndpoint, sessionKey, setSessionKey } from "../lib/local-ai";

export function useApiConnection() {
  const [baseUrl, setBaseUrl] = useState(() => aiSettings().baseUrl);
  const [model, setModel] = useState(() => aiSettings().model);
  const [key, setKey] = useState(() => sessionKey(baseUrl));
  return {
    baseUrl,
    model,
    key,
    setModel,
    changeAddress(value: string) {
      setBaseUrl(value);
      setKey("");
      setSessionKey("", "");
    },
    changeKey(value: string) {
      setKey(value);
      setSessionKey(baseUrl.trim(), value);
    },
    ready: apiEndpoint(baseUrl) && !!model.trim(),
    request: { baseUrl: baseUrl.trim(), apiKey: key || null },
  };
}
export function ApiFields({
  connection,
  disabled,
}: {
  connection: ReturnType<typeof useApiConnection>;
  disabled: boolean;
}) {
  return (
    <fieldset className="api-fields" disabled={disabled}>
      <label>
        API 基础地址
        <input
          value={connection.baseUrl}
          maxLength={2048}
          onChange={(e) => connection.changeAddress(e.target.value)}
        />
      </label>
      {!apiEndpoint(connection.baseUrl) && (
        <p className="notice">请输入 HTTPS 地址或本机 HTTP 地址。</p>
      )}
      <label>
        模型名称
        <input
          value={connection.model}
          maxLength={200}
          placeholder="模型 ID"
          onChange={(e) => connection.setModel(e.target.value)}
        />
      </label>
      <label>
        API 密钥（可选）
        <input
          type="password"
          autoComplete="off"
          value={connection.key}
          maxLength={4096}
          onChange={(e) => connection.changeKey(e.target.value)}
        />
      </label>
    </fieldset>
  );
}
