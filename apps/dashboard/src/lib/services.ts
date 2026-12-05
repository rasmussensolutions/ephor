import type {
  BuildResources,
  ReleaseSummary,
  ServiceDomains,
  ServicePresentation,
  ServiceRuntime,
  ServiceSource,
  ServiceSpec,
  ServiceTopology,
} from "@ephor/api/services";
export interface Service {
  observedAt?: number;
  deletionPending?: boolean;
  id: string;
  machineId: string;
  name: string;
  presentation?: ServicePresentation;
  domain: string | null;
  domains?: ServiceDomains;
  spec: Omit<ServiceSpec, "environment" | "registry"> & {
    environment: string[];
    registry: { server: string; username: string } | null;
  };
  source: ServiceSource;
  autoDeploy: boolean;
  currentDeployment: string | null;
  release?: ReleaseSummary;
  variableConnections?: { serviceId: string; variables: string[] }[];
  variablesPending?: boolean;
  resourcesPending?: boolean;
  requiredWorkerProtocol?: number;
  runtime: ServiceRuntime | null;
  runtimeAt: number;
  topology?: ServiceTopology;
}
export interface Deployment {
  id: string;
  service_id: string;
  status: string;
  action: string;
  created_at: number;
  updated_at: number;
  source_ref: string | null;
  digest: string | null;
  error: string | null;
}
export interface ServiceList {
  services: Service[];
  deployments: Deployment[];
  workers: { machine_id: string; last_seen: number; version?: string }[];
  builds: {
    id: string;
    service_id: string;
    status: string;
    phase: string;
    source_ref?: string | null;
    resources?: BuildResources | null;
    retry_at?: number;
    logs: string;
    error: string | null;
    created_at: number;
    updated_at?: number;
  }[];
}

export function bytes(value: number) {
  const units = ["B", "KiB", "MiB", "GiB", "TiB"];
  const index = Math.min(
    Math.floor(Math.log(Math.max(1, value)) / Math.log(1024)),
    units.length - 1,
  );
  return `${(value / 1024 ** index).toFixed(index ? 1 : 0)} ${units[index]}`;
}
export function uptime(seconds: number) {
  if (seconds < 60) return `${Math.floor(seconds)}s`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m`;
  if (seconds < 86400)
    return `${Math.floor(seconds / 3600)}h ${Math.floor((seconds % 3600) / 60)}m`;
  return `${Math.floor(seconds / 86400)}d ${Math.floor((seconds % 86400) / 3600)}h`;
}
export function serviceStatus(s: Service, data: ServiceList) {
  if (s.deletionPending) return "Deleting";
  const observedAt = s.observedAt ?? Date.now();
  const job = data.deployments.find(
    (d) => d.service_id === s.id && ["queued", "running"].includes(d.status),
  );
  if (job)
    return job.action === "stop"
      ? "Stopping"
      : job.action === "backup"
        ? "Backing up"
        : job.action === "restore"
          ? "Restoring"
          : "Deploying";
  const build = data.builds.find(
    (b) =>
      b.service_id === s.id &&
      ["queued", "running", "built"].includes(b.status),
  );
  if (build && s.runtime?.status !== "running")
    return build.phase === "waiting" ? "Waiting for resources" : "Building";
  if (s.runtimeAt && observedAt - s.runtimeAt > 120000) return "Unavailable";
  if (s.runtime?.catalog?.recoveryRequired) {
    const completed = data.deployments.find(
      (d) =>
        d.service_id === s.id &&
        ["deploy", "stop", "backup", "restore"].includes(d.action) &&
        ["succeeded", "failed"].includes(d.status),
    );
    // The worker reports telemetry independently of deployment receipts. Its
    // durable recovery marker is also set during normal startup. A successful
    // receipt can arrive before the next snapshot clears that marker, including
    // an already-in-flight snapshot. Wait for fresh telemetry instead of telling
    // the operator to recover an app that just deployed successfully.
    if (
      completed?.status === "succeeded" &&
      (s.runtimeAt <= completed.updated_at ||
        observedAt - completed.updated_at < 60000)
    )
      return "Updating status";
    return "Recovery required";
  }
  if (s.runtime)
    return (
      (
        {
          running: "Running",
          stopped: "Stopped",
          unhealthy: "Unhealthy",
          missing: "Missing",
        } as Record<string, string>
      )[s.runtime.status] ?? "Unavailable"
    );
  return data.deployments.find((d) => d.service_id === s.id)?.status ===
    "failed" ||
    data.builds.find((b) => b.service_id === s.id)?.status === "failed"
    ? "Failed"
    : "Not deployed";
}
export function serviceNeedsAttention(status: string, service?: Service) {
  return (
    service?.release?.latest?.status === "failed" ||
    (service?.release?.latest?.status === "queued" &&
      service.release.latest.phase === "waiting") ||
    [
      "Failed",
      "Unhealthy",
      "Missing",
      "Unavailable",
      "Recovery required",
    ].includes(status)
  );
}
export function currentMetrics(s: Service) {
  return s.runtimeAt > (s.observedAt ?? Date.now()) - 120000 &&
    ["running", "unhealthy"].includes(s.runtime?.status ?? "")
    ? (s.runtime?.metrics ?? null)
    : null;
}
export const code =
  "max-h-96 overflow-auto overscroll-contain whitespace-pre-wrap break-all rounded-lg border bg-background p-4 font-mono text-xs leading-relaxed";

export function releaseNotice(service: Service) {
  const latest = service.release?.latest;
  if (!latest) return null;
  const label =
    latest.status === "failed"
      ? "Latest failed"
      : latest.status === "queued" && latest.phase === "worker-update"
        ? "Worker update required"
        : latest.status === "queued" && latest.phase === "waiting"
          ? "Waiting for resources"
          : ["queued", "running", "built"].includes(latest.status)
            ? latest.kind === "build"
              ? "Building update"
              : "Deploying update"
            : null;
  if (!label) return null;
  const serving = service.release?.currentCommit;
  const detail = `${serving ? `Serving ${serving.slice(0, 8)} · ` : ""}${latest.commit ? `Update ${latest.commit.slice(0, 8)} · ` : ""}${label.toLowerCase()}`;
  return { label, detail, id: latest.id, failed: latest.status === "failed" };
}

export function buildResourceDetail(r: BuildResources) {
  if (r.reason === "memory")
    return `Waiting for memory · ${bytes((r.requiredMemoryMb + r.reserveMemoryMb) * 1024 ** 2)} required including host reserve, ${bytes(r.availableMemoryMb * 1024 ** 2)} available`;
  if (r.reason === "disk")
    return `Disk space · ${bytes(r.diskRequiredBytes)} required, ${bytes(r.diskAvailableBytes)} available`;
  if (r.reason === "unknown")
    return "Could not read machine capacity. Check the deployment worker.";
  return `Automatic resources · ${bytes(r.memoryMb * 1024 ** 2)} memory limit · ${r.cpus} CPU${r.peakMemoryMb ? ` · ${bytes(r.peakMemoryMb * 1024 ** 2)} peak memory` : ""}`;
}
