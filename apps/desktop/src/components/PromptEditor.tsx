import { useRef } from "react";
import { promptDefaults, tokens, type PromptMode } from "../lib/prompts";

export function PromptEditor({
  mode,
  value,
  onChange,
  disabled,
}: {
  mode: PromptMode;
  value: string;
  onChange: (value: string) => void;
  disabled: boolean;
}) {
  const input = useRef<HTMLTextAreaElement>(null);
  function insert(name: string) {
    const field = input.current;
    if (!field) return;
    const token = `{{${name}}}`;
    const offset = field.selectionStart;
    onChange(value.slice(0, offset) + token + value.slice(field.selectionEnd));
    requestAnimationFrame(() => {
      field.focus();
      field.setSelectionRange(offset + token.length, offset + token.length);
    });
  }
  return (
    <details className="prompt-editor">
      <summary>自定义提示词</summary>
      <fieldset disabled={disabled}>
        <label>
          提示词模板
          <textarea
            ref={input}
            value={value}
            rows={6}
            maxLength={16384}
            onChange={(e) => onChange(e.target.value)}
          />
        </label>
        <div className="prompt-tokens" aria-label="插入上下文变量">
          {tokens[mode].map((name) => (
            <button key={name} onClick={() => insert(name)}>{`{{${name}}}`}</button>
          ))}
        </div>
        <button onClick={() => onChange(promptDefaults[mode])}>恢复默认模板</button>
      </fieldset>
    </details>
  );
}
