import { useState } from "react";
import {
  type ActiveService,
  aiSettings,
  apiEndpoint,
  sessionKey,
  setSessionKey,
} from "../lib/local-ai";

export function useApiConnection() {
  const [profile, setProfile] = useState(() => aiSettings().profile);
  const [baseUrl, setBaseUrl] = useState(() => aiSettings().baseUrl);
  const [model, setModel] = useState(() => aiSettings().model);
  const [key, setKey] = useState(() => (profile ? "" : sessionKey(baseUrl)));
  return {
    baseUrl,
    model,
    key,
    profile,
    select(service?: ActiveService & { baseUrl: string; model: string }) {
      setProfile(service);
      setBaseUrl(service?.baseUrl ?? baseUrl);
      setModel(service?.model ?? model);
      setKey("");
      setSessionKey("", "");
    },
    setModel,
    changeAddress(value: string) {
      setProfile(undefined);
      setBaseUrl(value);
      setKey("");
      setSessionKey("", "");
    },
    changeKey(value: string) {
      setKey(value);
      setSessionKey(baseUrl.trim(), value);
    },
    ready: apiEndpoint(baseUrl) && !!model.trim(),
    request: {
      baseUrl: baseUrl.trim(),
      apiKey: profile ? null : key || null,
      ...(profile ? { profileId: profile.id, responses: profile.responses } : {}),
    },
  };
}
export function ApiFields({
  connection,
  disabled,
  collapsible = false,
  hideKey = false,
}: {
  connection: ReturnType<typeof useApiConnection>;
  disabled: boolean;
  collapsible?: boolean;
  hideKey?: boolean;
}) {
  const [initiallyOpen] = useState(() => !connection.ready);
  const fields = (
    <fieldset className="api-fields" disabled={disabled}>
      {connection.profile && (
        <strong data-service>
          {connection.profile.name} ·{" "}
          {connection.profile.responses ? "Responses" : "Chat Completions"}
        </strong>
      )}
      <label>
        API 基础地址
        <input
          readOnly={!!connection.profile}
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
          readOnly={!!connection.profile}
          value={connection.model}
          maxLength={200}
          placeholder="模型 ID"
          onChange={(e) => connection.setModel(e.target.value)}
        />
      </label>
      {!connection.profile && !hideKey && (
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
      )}
    </fieldset>
  );
  return collapsible ? (
    <details className="request-api-settings" open={initiallyOpen}>
      <summary>API 设置{connection.model && ` · ${connection.model}`}</summary>
      {fields}
    </details>
  ) : (
    fields
  );
}
