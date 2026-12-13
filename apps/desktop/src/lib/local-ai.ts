import type { ExplanationProvider } from "@diffkin/protocol";

export const providerNames: Record<ExplanationProvider, string> = {
  codex: "Codex",
  claude: "Claude Code",
  openai: "OpenAI 兼容 API",
  pi: "Pi",
  trae: "Trae CLI",
  acp: "自定义 ACP 工具",
};

const storageKey = "diffkin.ai.v1";
const defaults = { baseUrl: "http://127.0.0.1:11434/v1", model: "" };
let credential = { baseUrl: "", key: "" };

export function apiEndpoint(value: string) {
  try {
    const url = new URL(value);
    return (
      !!url.hostname &&
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash &&
      (url.protocol === "https:" ||
        (url.protocol === "http:" &&
          (url.hostname === "localhost" ||
            url.hostname === "[::1]" ||
            /^127\.\d+\.\d+\.\d+$/.test(url.hostname))))
    );
  } catch {
    return false;
  }
}

export type ActiveService = { id: string; name: string; responses: boolean };
export function aiSettings(): {
  profile?: ActiveService;
  provider: ExplanationProvider | null;
  baseUrl: string;
  model: string;
} {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) ?? "{}");
    return {
      profile:
        typeof saved.profile?.id === "string" &&
        typeof saved.profile.name === "string" &&
        typeof saved.profile.responses === "boolean"
          ? { id: saved.profile.id, name: saved.profile.name, responses: saved.profile.responses }
          : undefined,
      provider: Object.hasOwn(providerNames, saved.provider) ? saved.provider : null,
      baseUrl:
        typeof saved.baseUrl === "string" && apiEndpoint(saved.baseUrl)
          ? saved.baseUrl
          : defaults.baseUrl,
      model: typeof saved.model === "string" ? saved.model : "",
    };
  } catch {
    return { provider: null, ...defaults };
  }
}

export function rememberApiConnection(baseUrl: string, model: string, profile?: ActiveService) {
  return rememberSettings(
    profile ? "openai" : aiSettings().provider,
    baseUrl,
    model,
    true,
    profile ?? null,
  );
}

export function rememberSettings(
  provider: ExplanationProvider | null,
  baseUrl: string,
  model: string,
  useApi = provider === "openai",
  selected?: ActiveService | null,
) {
  const settings = aiSettings();
  try {
    localStorage.setItem(
      storageKey,
      JSON.stringify({
        ...settings,
        provider,
        ...(useApi && apiEndpoint(baseUrl)
          ? {
              baseUrl,
              model,
              profile:
                selected === undefined
                  ? baseUrl === settings.baseUrl && model === settings.model
                    ? settings.profile
                    : undefined
                  : selected
                    ? { id: selected.id, name: selected.name, responses: selected.responses }
                    : undefined,
            }
          : {}),
      }),
    );
    return true;
  } catch {
    return false;
  }
}

export function sessionKey(baseUrl: string) {
  return credential.baseUrl === baseUrl ? credential.key : "";
}
export function setSessionKey(baseUrl: string, key: string) {
  credential = { baseUrl, key };
}
