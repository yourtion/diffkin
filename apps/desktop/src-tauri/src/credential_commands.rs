use diffkin_domain::RepositoryError;
use diffkin_explanation::credentials::{self, Profile, Source};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons};

#[tauri::command]
pub async fn ai_profiles() -> Result<Vec<Profile>, RepositoryError> {
    tauri::async_runtime::spawn_blocking(credentials::list)
        .await
        .map_err(crate::internal)?
}

#[tauri::command]
pub async fn ai_profile_save(
    app: tauri::AppHandle,
    profile: Profile,
    manual: Option<String>,
) -> Result<Profile, RepositoryError> {
    profile.validate()?;
    if !matches!(profile.source, Source::Manual) {
        let description = serde_json::to_string(&profile.source).map_err(crate::internal)?;
        let message=format!("仅信任你自己配置的凭据来源。保存后应用可自动执行指定程序或读取变量，并将密钥发送至下列服务。\n地址：{}\n模型：{}\n来源：{}",profile.base_url,profile.model,description);
        if !app
            .dialog()
            .message(message)
            .title("授权 AI 凭据来源")
            .buttons(MessageDialogButtons::OkCancel)
            .blocking_show()
        {
            return Err(RepositoryError::Cancelled {
                message: "未授权保存凭据来源".into(),
            });
        }
    }
    tauri::async_runtime::spawn_blocking(move || credentials::save(profile, manual))
        .await
        .map_err(crate::internal)?
}

#[tauri::command]
pub async fn ai_profile_manage(
    id: String,
    action: String,
    manual: Option<String>,
) -> Result<(), RepositoryError> {
    tauri::async_runtime::spawn_blocking(move || credentials::manage(&id, &action, manual))
        .await
        .map_err(crate::internal)?
}
