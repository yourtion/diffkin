import { useLayoutEffect, useRef, useState } from "react";
import type { AppPreferences } from "@diffkin/protocol";
import { AiPreferences } from "./AiPreferences";

export function PreferencesPanel({
  preferences,
  onChange,
  status,
  failure,
  onSave,
  onClose,
  available,
}: {
  preferences: AppPreferences;
  onChange: (change: (previous: AppPreferences) => AppPreferences) => void;
  status: string;
  failure: boolean;
  onSave: () => void;
  onClose: () => void;
  available: boolean;
}) {
  const drawer = useRef<HTMLDialogElement>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  useLayoutEffect(() => {
    const dialog = drawer.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return (
    <dialog
      className="preferences-drawer"
      ref={drawer}
      aria-label="设置"
      onCancel={onClose}
      onPointerDown={(event) => {
        if (
          event.target === event.currentTarget &&
          event.clientX < event.currentTarget.getBoundingClientRect().left
        )
          onClose();
      }}
    >
      <section className="preferences-panel" aria-label="本地设置">
        <header>
          <h2>本地设置</h2>
          <button type="button" onClick={onClose}>
            收起设置
          </button>
        </header>
        <fieldset>
          <legend>阅读</legend>
          <label>
            阅读密度
            <select
              value={preferences.view.comfortable ? "comfortable" : "compact"}
              onChange={(event) => {
                const comfortable = event.target.value === "comfortable";
                onChange((current) => ({ ...current, view: { ...current.view, comfortable } }));
              }}
            >
              <option value="compact">紧凑</option>
              <option value="comfortable">舒适</option>
            </select>
          </label>
          <label>
            默认视图{" "}
            <select
              aria-label="默认差异视图"
              value={preferences.view.layout}
              onChange={(event) =>
                onChange((current) => ({
                  ...current,
                  view: { ...current.view, layout: event.target.value as "split" | "unified" },
                }))
              }
            >
              <option value="split">双栏</option>
              <option value="unified">统一</option>
            </select>
          </label>
          <label className="check">
            <input
              type="checkbox"
              checked={preferences.view.foldFormats}
              onChange={(event) =>
                onChange((current) => ({
                  ...current,
                  view: { ...current.view, foldFormats: event.target.checked },
                }))
              }
            />
            自动收起已证明的格式变化
          </label>
          <label className="check">
            <input
              type="checkbox"
              checked={preferences.view.collapseUnchanged}
              onChange={(event) =>
                onChange((current) => ({
                  ...current,
                  view: { ...current.view, collapseUnchanged: event.target.checked },
                }))
              }
            />
            折叠未修改区域
          </label>
        </fieldset>
        <AiPreferences />
        <fieldset>
          <legend>数据与隐私</legend>
          <p>
            仓库路径、比较模式和阅读偏好保存在本机。清空最近仓库会移除历史路径，不影响仓库或已保存的审查。
          </p>
          {confirmClear ? (
            <div>
              <button
                onClick={() => {
                  onChange((current) => ({ ...current, recent: [] }));
                  setConfirmClear(false);
                }}
              >
                确认清空
              </button>
              <button onClick={() => setConfirmClear(false)}>取消</button>
            </div>
          ) : (
            <button disabled={!preferences.recent.length} onClick={() => setConfirmClear(true)}>
              清空最近仓库
            </button>
          )}
        </fieldset>
        <output className={failure ? "picker-error" : "preferences-status"}>{status}</output>
        {failure && available && (
          <button type="button" onClick={onSave}>
            保存当前设置并替换本地文件
          </button>
        )}
      </section>
    </dialog>
  );
}
