use super::*;
use std::{collections::VecDeque, time::Instant};

/// Only digests and validated answers survive replacement of the active preview.
#[derive(Default)]
pub struct BriefCache(VecDeque<([u8; 32], Instant, BriefAnswer)>);
impl BriefCache {
    pub fn restore(
        &mut self,
        prepared: &mut PreparedBrief,
        mut repository: impl FnMut(&str) -> Result<String, RepositoryError>,
    ) -> Result<(), RepositoryError> {
        let options = &prepared.options;
        let Some(profile) = &options.reuse_profile else {
            return Ok(());
        };
        if !options.by_dependency
            || options.provider != ExplanationProvider::Openai
            || profile.is_empty()
        {
            return Err(invalid("增量复核需选择已保存的 API 服务和依赖分批"));
        }
        self.0
            .retain(|(_, time, _)| time.elapsed() < Duration::from_secs(1800));
        let config = json!([
            profile,
            options.base_url,
            options.model,
            options.responses,
            options.effort,
            options.stream,
            prepared.preview.system
        ])
        .to_string();
        for (batch, evidence) in prepared.preview.batches.iter_mut().zip(&prepared.evidence) {
            let first = evidence.iter().next().expect("non-empty batch").0 as usize;
            let repo = repository(&options.sources[first].snapshot_id)?;
            if repo.is_empty() {
                return Err(invalid("无法确定仓库身份，已停止复用"));
            }
            let mut hash = Sha256::new();
            hash.update(json!([repo, config, batch.prompt]).to_string());
            hash.update(prepared.fingerprints[first]);
            let key = hash.finalize().into();
            prepared.keys.push(key);
            if let Some((_, _, answer)) = self.0.iter().find(|item| item.0 == key) {
                if let Ok(mut checked) = validate(json!({"points":answer.points}), evidence) {
                    if checked.rejected == 0 {
                        checked.rejected = answer.rejected;
                        batch.reused = Some(checked);
                    }
                }
            }
        }
        Ok(())
    }
    pub fn remember(&mut self, prepared: &PreparedBrief, index: usize, answer: &BriefAnswer) {
        if let Some(&key) = prepared.keys.get(index) {
            self.0.retain(|entry| entry.0 != key);
            self.0.push_front((key, Instant::now(), answer.clone()));
            self.0.truncate(32);
        }
    }
}
