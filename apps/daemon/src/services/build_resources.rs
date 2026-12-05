//! Host admission and container-level accounting. Budgets never overcommit the
//! memory available at admission, and CPU shares favor production containers.
use super::*;

const MIB: u64 = 1024 * 1024;

#[derive(Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Resources {
    pub memory_mb: u64,
    pub cpus: f64,
    pub peak_memory_mb: u64,
    pub required_memory_mb: u64,
    pub available_memory_mb: u64,
    pub reserve_memory_mb: u64,
    pub reason: Option<String>,
    pub disk_required_bytes: u64,
    pub disk_available_bytes: u64,
    pub observed_at: u64,
}

pub(super) fn budget(total: u64, available: u64, cores: usize, required: u64) -> Resources {
    let reserve = (total / 10).max(512 * MIB);
    let memory = (available.saturating_sub(reserve) / MIB).min(32768);
    Resources {
        memory_mb: memory,
        cpus: (cores as f64 - 1.0).clamp(0.5, 16.0),
        required_memory_mb: required.max(512),
        available_memory_mb: available / MIB,
        reserve_memory_mb: reserve.div_ceil(MIB),
        reason: (memory < required.max(512)).then(|| "memory".into()),
        observed_at: std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap_or_default()
            .as_millis() as u64,
        ..Resources::default()
    }
}

pub(super) fn admission(required: u64) -> Resources {
    let supported = catalog::api(reqwest::Method::GET, "/info", Value::Null)
        .is_ok_and(|info| info["MemoryLimit"] == true && info["SwapLimit"] == true);
    if !supported {
        return Resources {
            required_memory_mb: required,
            reason: Some("unknown".into()),
            ..Resources::default()
        };
    }
    let mut system = sysinfo::System::new();
    system.refresh_memory();
    let mut result = budget(
        system.total_memory(),
        system.available_memory(),
        std::thread::available_parallelism().map_or(1, usize::from),
        required,
    );
    match storage::capacity(5 * 1024 * MIB) {
        Ok(Some((required, available))) => {
            result.reason = Some("disk".into());
            result.disk_required_bytes = required;
            result.disk_available_bytes = available;
        }
        Ok(None) => (),
        Err(_) => result.reason = Some("unknown".into()),
    }
    result
}

#[derive(Default)]
pub(super) struct Monitor {
    pub resources: Resources,
    pub oom: bool,
    container: Option<String>,
    cgroup: Option<PathBuf>,
}
impl Monitor {
    pub fn new(resources: Resources) -> Self {
        Self {
            resources,
            ..Self::default()
        }
    }
    pub fn watch(&mut self, container: String) {
        self.container = Some(container);
        self.cgroup = None;
    }
    pub fn sample(&mut self) {
        let Some(name) = &self.container else { return };
        if let Ok(value) = inspect(name) {
            self.oom |= value["State"]["OOMKilled"] == true;
            if self.cgroup.is_none() {
                if let Some(pid) = value["State"]["Pid"].as_u64().filter(|p| *p > 0) {
                    if let Ok(text) = fs::read_to_string(format!("/proc/{pid}/cgroup")) {
                        if let Some(path) = text.lines().find_map(|l| l.strip_prefix("0::")) {
                            // Kernel-supplied path, with no parent traversal (also works in nested fixtures).
                            if !path.split('/').any(|p| p == "..") {
                                self.cgroup = Some(
                                    Path::new("/sys/fs/cgroup").join(path.trim_start_matches('/')),
                                );
                            }
                        } else if let Some(path) = text.lines().find_map(|line| {
                            let mut parts = line.splitn(3, ':');
                            parts.next()?;
                            let controllers = parts.next()?;
                            let path = parts.next()?;
                            controllers
                                .split(',')
                                .any(|c| c == "memory")
                                .then_some(path)
                        }) {
                            if !path.split('/').any(|p| p == "..") {
                                self.cgroup = Some(
                                    Path::new("/sys/fs/cgroup/memory")
                                        .join(path.trim_start_matches('/')),
                                );
                            }
                        }
                    }
                }
            }
        }
        if self.cgroup.as_ref().is_none_or(|p| {
            !p.join("memory.peak").exists() && !p.join("memory.max_usage_in_bytes").exists()
        }) {
            if let Ok(stats) = catalog::api(
                reqwest::Method::GET,
                &format!("/containers/{name}/stats?stream=false&one-shot=true"),
                Value::Null,
            ) {
                let mem = &stats["memory_stats"];
                let peak = mem["max_usage"]
                    .as_u64()
                    .unwrap_or(0)
                    .max(mem["usage"].as_u64().unwrap_or(0));
                self.resources.peak_memory_mb =
                    self.resources.peak_memory_mb.max(peak.div_ceil(MIB));
            }
        }
        if let Some(path) = &self.cgroup {
            if let Ok(text) = fs::read_to_string(path.join("memory.peak"))
                .or_else(|_| fs::read_to_string(path.join("memory.max_usage_in_bytes")))
            {
                if let Ok(peak) = text.trim().parse::<u64>() {
                    self.resources.peak_memory_mb =
                        self.resources.peak_memory_mb.max(peak.div_ceil(MIB));
                }
            }
            if let Ok(text) = fs::read_to_string(path.join("memory.events"))
                .or_else(|_| fs::read_to_string(path.join("memory.oom_control")))
            {
                self.oom |= text.lines().any(|line| {
                    line.strip_prefix("oom_kill ")
                        .is_some_and(|n| n.trim().parse::<u64>().unwrap_or(0) > 0)
                });
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn budgets_preserve_headroom_and_do_not_require_legacy_four_gib() {
        let r = budget(7800 * MIB, 3900 * MIB, 4, 512);
        assert_eq!(r.memory_mb, 3120);
        assert_eq!(r.cpus, 3.0);
        assert_eq!(r.reason, None);
        assert_eq!(
            budget(7800 * MIB, 3900 * MIB, 4, 4000).reason.as_deref(),
            Some("memory")
        );
        assert_eq!(budget(1024 * MIB, 200 * MIB, 1, 512).memory_mb, 0);
        assert_eq!(budget(1024 * MIB, 1024 * MIB, 1, 512).cpus, 0.5);
        assert_eq!(
            budget(128 * 1024 * MIB, 120 * 1024 * MIB, 64, 512).memory_mb,
            32768
        );
    }
    #[test]
    #[ignore = "requires isolated Linux Docker engine and internet"]
    fn detects_child_oom_and_records_peak() -> Result<()> {
        let name = "ephor-resource-oom-test";
        let _ = d(&["rm", "-fv", name], 30);
        d(
            &[
                "run",
                "-d",
                "--name",
                name,
                "--memory=64m",
                "--memory-swap=64m",
                "--cpus=0.5",
                "--entrypoint=/bin/sleep",
                "docker.io/moby/buildkit:v0.35.0",
                "infinity",
            ],
            180,
        )?;
        let mut monitor = Monitor::default();
        monitor.watch(name.into());
        monitor.sample();
        let result = d(
            &[
                "exec",
                name,
                "awk",
                "BEGIN { for (i=0; ; i++) a[i]=sprintf(\"%01024d\",i) }",
            ],
            60,
        );
        monitor.sample();
        let _ = d(&["rm", "-fv", name], 30);
        assert!(result.is_err());
        assert!(
            monitor.oom,
            "Must detect child OOM even when PID 1 survives"
        );
        assert!(monitor.resources.peak_memory_mb >= 50);
        Ok(())
    }
}
