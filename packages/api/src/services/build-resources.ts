import { AuthError } from "../auth/store";
import { object, type ServiceSource } from "./spec";

export interface BuildResources {
  memoryMb: number;
  cpus: number;
  peakMemoryMb: number;
  requiredMemoryMb: number;
  availableMemoryMb: number;
  reserveMemoryMb: number;
  reason: "memory" | "disk" | "unknown" | null;
  diskRequiredBytes: number;
  diskAvailableBytes: number;
  observedAt: number;
}

export function readBuildResources(value: unknown): BuildResources {
  const b = object(value);
  const result = {} as BuildResources;
  for (const key of [
    "memoryMb",
    "cpus",
    "peakMemoryMb",
    "requiredMemoryMb",
    "availableMemoryMb",
    "reserveMemoryMb",
    "diskRequiredBytes",
    "diskAvailableBytes",
    "observedAt",
  ] as const) {
    const n = b[key];
    if (
      typeof n !== "number" ||
      !Number.isFinite(n) ||
      n < 0 ||
      n > Number.MAX_SAFE_INTEGER
    )
      throw new AuthError("INVALID_BUILD_RESOURCES");
    result[key] = n;
  }
  if (
    result.memoryMb > 32768 ||
    result.requiredMemoryMb > 65536 ||
    result.peakMemoryMb > 65536 ||
    result.cpus > 16 ||
    (b.reason !== null &&
      b.reason !== "memory" &&
      b.reason !== "disk" &&
      b.reason !== "unknown")
  )
    throw new AuthError("INVALID_BUILD_RESOURCES");
  result.reason = b.reason as BuildResources["reason"];
  return result;
}

// Learn only from the same repository and build recipe, never another app's peak.
export function resourceKey(source: ServiceSource) {
  return JSON.stringify([
    source.repositoryId,
    source.branch,
    source.context ?? ".",
    source.dockerfile ?? "Dockerfile",
    source.buildType ?? "auto",
    source.architecture,
  ]);
}
