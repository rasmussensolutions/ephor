import { GlobeIcon } from "@phosphor-icons/react/dist/csr/Globe";
import { ServiceStatus } from "@/components/services/service-status";
import type { Project } from "@/lib/projects";
import { releaseNotice, type Service } from "@/lib/services";
import { ServiceMachineLabel } from "./service-machine-label";
import { ServiceProjectBadge } from "./service-project-badge";

export function ServiceCardSummary({
  status,
  machineName,
  project,
  domain,
  service,
}: {
  status: string;
  service?: Service;
  machineName?: string;
  project?: Project;
  domain?: string | null;
}) {
  const notice = service ? releaseNotice(service) : null;
  return (
    <div className="flex min-h-0 flex-1 flex-col justify-center gap-1.5 px-3 py-2">
      <div className="flex min-w-0 items-center justify-between gap-2 px-2">
        <div className="flex min-w-0 flex-col gap-1">
          <ServiceStatus status={status} />
          {notice && (
            <span
              title={notice.detail}
              className={`truncate text-xs ${notice.failed ? "text-amber-700 dark:text-amber-400" : "text-muted-foreground"}`}
            >
              {notice.label}
            </span>
          )}
        </div>
        <ServiceProjectBadge project={project} />
      </div>
      <div
        className="flex min-w-0 items-center gap-2 px-2 text-xs text-muted-foreground"
        title={domain ?? "No public domain configured"}
      >
        <GlobeIcon aria-hidden size={14} className="shrink-0" />
        <span className="truncate">{domain || "Private"}</span>
      </div>
      <ServiceMachineLabel name={machineName} />
    </div>
  );
}
