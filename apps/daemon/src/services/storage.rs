//! Bounded, ownership-scoped collection. Never run a global Docker prune.
use super::*;
use std::collections::BTreeSet;

const GIB: u64 = 1024 * 1024 * 1024;
const IMAGE_GRACE_SECONDS: u64 = 3600;
pub(super) const INTERVAL: Duration = Duration::from_secs(300);

pub(super) fn reserve(total: u64) -> u64 {
    (5 * GIB).max(total / 10)
}

// Check the actual Docker filesystem as well as Ephor's build workspace. They
// need not share a mount. Failure to discover capacity must fail closed.
pub(super) fn capacity(extra: u64) -> Result<Option<(u64, u64)>> {
    let info = catalog::api(reqwest::Method::GET, "/info", Value::Null)?;
    let docker_root = info["DockerRootDir"]
        .as_str()
        .context("No Docker storage path")?;
    let disks = sysinfo::Disks::new_with_refreshed_list();
    let mut paths = vec![Path::new(STATE), Path::new(docker_root)];
    // Docker's containerd image store can be on a different filesystem from its
    // volumes. Include the standard containerd root when present.
    if Path::new("/var/lib/containerd").exists() {
        paths.push(Path::new("/var/lib/containerd"));
    }
    for path in paths {
        let disk = disks
            .iter()
            .filter(|d| path.starts_with(d.mount_point()))
            .max_by_key(|d| d.mount_point().as_os_str().len())
            .context("INSUFFICIENT_CAPACITY")?;
        let required = reserve(disk.total_space()).saturating_add(extra);
        if disk.available_space() <= required {
            return Ok(Some((required, disk.available_space())));
        }
    }
    Ok(None)
}
pub(super) fn require_capacity(extra: u64) -> Result<()> {
    ensure!(capacity(extra)?.is_none(), "INSUFFICIENT_CAPACITY");
    Ok(())
}

#[derive(Deserialize)]
#[serde(rename_all = "PascalCase")]
struct Image {
    id: String,
    #[serde(default)]
    repo_tags: Option<Vec<String>>,
    #[serde(default)]
    repo_digests: Option<Vec<String>>,
    labels: Option<BTreeMap<String, String>>,
    created: u64,
}

fn sha(value: &str) -> bool {
    value.len() == 71
        && value.starts_with("sha256:")
        && value[7..].bytes().all(|b| b.is_ascii_hexdigit())
}
fn pin(pins: &mut BTreeSet<String>, value: &str) {
    pins.insert(value.to_owned());
    if let Some((_, digest)) = value.split_once('@') {
        pins.insert(digest.to_owned());
    }
}
fn service_pins(service: &Service, pins: &mut BTreeSet<String>) {
    for revision in service.active.iter().chain(service.previous.iter()) {
        pin(pins, &revision.digest);
        pin(pins, &revision.job.spec.image);
    }
    if let Some(app) = &service.app {
        for image in catalog::retained_images(app) {
            pin(pins, image);
        }
    }
}
fn collectable(image: &Image, pins: &BTreeSet<String>, now: u64) -> bool {
    if !sha(&image.id)
        || pins.contains(&image.id)
        || now.saturating_sub(image.created) < IMAGE_GRACE_SECONDS
    {
        return false;
    }
    let Some(service) = image.labels.as_ref().and_then(|l| l.get("ephor.service")) else {
        return false;
    };
    let Some(tags) = &image.repo_tags else {
        return false;
    };
    // Existing builds already carry ephor.service. Require both the label and
    // exact generated namespace/tag format, including on legacy images.
    if !id(service)
        || tags.is_empty()
        || !tags.iter().all(|tag| {
            tag.strip_prefix(&format!("ephor.local/{service}:"))
                .is_some_and(id)
                && !pins.contains(tag)
        })
    {
        return false;
    }
    !image.repo_digests.iter().flatten().any(|digest| {
        pins.contains(digest)
            || digest
                .split_once('@')
                .is_some_and(|(_, d)| pins.contains(d))
    })
}

pub(super) fn maintain(client: &Client, settings: &Settings, state: &mut State) -> Result<()> {
    // A worker's exclusive lock serializes maintenance with deploy/build/backup.
    // Pending receipts and recovery state must be reconciled before collection.
    if state.journal.is_some()
        || Path::new(STATE).join("build-receipt.json").exists()
        || Path::new(STATE).join("backup.json").exists()
    {
        return Ok(());
    }
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Policy {
        version: u8,
        protected_images: Vec<String>,
        protected_backups: Vec<BackupPin>,
    }
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct BackupPin {
        service_id: String,
        backup_id: String,
    }
    // Old/offline panels cannot attest to queued builds or rollback references.
    // In that case image collection is skipped, never guessed from Docker alone.
    let policy: Policy =
        serde_json::from_value(post(client, settings, "storage-policy", json!({}))?)?;
    ensure!(policy.version == 1, "Unsupported storage retention policy");
    let backup_pins = policy
        .protected_backups
        .into_iter()
        .map(|b| (b.service_id, b.backup_id))
        .collect();
    catalog::rotate_backups(state, &backup_pins)?;
    collect_images(
        state,
        settings,
        &policy.protected_images,
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)?
            .as_secs(),
    )
}
fn collect_images(
    state: &State,
    settings: &Settings,
    protected: &[String],
    now: u64,
) -> Result<()> {
    let mut pins = BTreeSet::new();
    for reference in protected {
        pin(&mut pins, reference);
    }
    for service in state.services.values() {
        service_pins(service, &mut pins);
    }
    pin(&mut pins, &settings.proxy_image);
    let containers = catalog::api(
        reqwest::Method::GET,
        "/containers/json?all=true",
        Value::Null,
    )?;
    for container in containers
        .as_array()
        .context("Invalid container inventory")?
    {
        pin(
            &mut pins,
            container["ImageID"]
                .as_str()
                .context("Missing container image")?,
        );
    }
    let images: Vec<Image> = serde_json::from_value(catalog::api(
        reqwest::Method::GET,
        "/images/json?all=true",
        Value::Null,
    )?)?;
    let mut removed = 0;
    for image in images.iter().filter(|i| {
        let recovering = i
            .labels
            .as_ref()
            .and_then(|l| l.get("ephor.service"))
            .and_then(|sid| state.services.get(sid))
            .and_then(|s| s.app.as_ref())
            .is_some_and(|a| a.recovery_required);
        !recovering && collectable(i, &pins, now)
    }) {
        // Immutable ID and no force: Docker also refuses a concurrent container
        // reference or multiple tags. Never recursively prune unrelated parents.
        let response = docker_client()?
            .delete(format!(
                "http://localhost/images/{}?force=false&noprune=true",
                image.id
            ))
            .send()?;
        match response.status().as_u16() {
            200 => removed += 1,
            404 | 409 => (),
            _ => anyhow::bail!("Image retention failed"),
        }
    }
    if removed > 0 {
        eprintln!("Storage retention removed {removed} unused Ephor images.");
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    fn fixture() -> Image {
        Image {
            id: format!("sha256:{}", "a".repeat(64)),
            repo_tags: Some(vec![format!(
                "ephor.local/{}:{}",
                "a".repeat(36),
                "b".repeat(36)
            )]),
            repo_digests: None,
            labels: Some(BTreeMap::from([("ephor.service".into(), "a".repeat(36))])),
            created: 1,
        }
    }
    #[test]
    fn collection_preserves_pins_grace_foreign_tags_and_unlabelled_images() {
        let mut image = fixture();
        let mut pins = BTreeSet::new();
        assert!(collectable(&image, &pins, 7200));
        assert!(!collectable(&image, &pins, 100));
        assert!(!collectable(&image, &pins, 0));
        pin(&mut pins, &format!("ephor.local/service@{}", image.id));
        assert!(!collectable(&image, &pins, 7200));
        pins.clear();
        pin(&mut pins, &image.repo_tags.as_ref().unwrap()[0]);
        assert!(!collectable(&image, &pins, 7200));
        pins.clear();
        image
            .repo_tags
            .as_mut()
            .unwrap()
            .push("owner/keep:latest".into());
        assert!(!collectable(&image, &pins, 7200));
        image = fixture();
        image.labels = None;
        assert!(!collectable(&image, &pins, 7200));
        image = fixture();
        image.repo_tags = None;
        assert!(!collectable(&image, &pins, 7200));
    }
    #[test]
    fn headroom_scales_with_disk_size() {
        assert_eq!(reserve(20 * GIB), 5 * GIB);
        assert_eq!(reserve(150 * GIB), 15 * GIB);
    }
    #[test]
    #[ignore = "isolated Linux Docker engine"]
    fn storage_retention_removes_only_unreferenced_owned_images() {
        let job = super::super::tests::job();
        let sid = &job.service_id;
        let base = "alpine:3.22";
        d(&["pull", base], 120).unwrap();
        let source = format!("retention-source-{sid}");
        d(&["create", "--name", &source, base], 30).unwrap();
        let mut images = Vec::new();
        for i in 0..5 {
            let tag = format!("ephor.local/{sid}:{:036}", i);
            let digest = d(
                &[
                    "commit",
                    "--change",
                    &format!("LABEL ephor.service={sid}"),
                    "--change",
                    &format!("CMD [\"{i}\"]"),
                    &source,
                    &tag,
                ],
                30,
            )
            .unwrap();
            images.push((tag, digest));
        }
        d(&["rm", &source], 30).unwrap();
        let used = format!("retention-used-{sid}");
        d(&["create", "--name", &used, &images[1].0], 30).unwrap();
        // A foreign tag must protect the entire underlying image.
        d(&["tag", &images[2].0, "owner/keep:latest"], 30).unwrap();
        let settings = Settings {
            panel: "https://invalid.example".into(),
            credential: String::new(),
            proxy_image: base.into(),
        };
        let mut state = State::default();
        state.services.insert(
            sid.clone(),
            Service {
                previous: Some(Revision {
                    job: job.clone(),
                    container: "stopped".into(),
                    digest: images[3].1.clone(),
                    port: 3000,
                }),
                ..Default::default()
            },
        );
        let future = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_secs()
            + 7200;
        collect_images(&state, &settings, &[images[0].0.clone()], future).unwrap();
        for image in &images[..4] {
            assert!(inspect(&image.0).is_ok(), "protected image removed");
        }
        assert!(inspect(&images[4].0).is_err(), "obsolete image retained");
        // Re-running collection is idempotent and keeps unrelated Docker data.
        collect_images(&state, &settings, &[images[0].0.clone()], future).unwrap();
        assert!(inspect(base).is_ok());
        d(&["rm", &used], 30).unwrap();
    }
}
