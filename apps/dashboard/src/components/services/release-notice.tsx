import { ClockIcon } from "@phosphor-icons/react/dist/csr/Clock";
import { WarningCircleIcon } from "@phosphor-icons/react/dist/csr/WarningCircle";
import { Link } from "@tanstack/react-router";
import { releaseNotice, type Service } from "@/lib/services";

export function ReleaseNotice({
  service,
  onOpen,
}: {
  service: Service;
  onOpen?: (id: string) => void;
}) {
  const notice = releaseNotice(service);
  if (!notice) return null;
  const Icon = notice.failed ? WarningCircleIcon : ClockIcon;
  const content = (
    <>
      <Icon aria-hidden size={14} className="shrink-0" />
      {notice.label}
    </>
  );
  const className = `inline-flex items-center gap-1.5 rounded-sm text-xs hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${notice.failed ? "text-amber-700 dark:text-amber-400" : "text-muted-foreground"}`;
  return onOpen ? (
    <button
      type="button"
      className={className}
      title={notice.detail}
      aria-label={notice.detail}
      onClick={() => onOpen(notice.id)}
    >
      {content}
    </button>
  ) : (
    <Link
      to="/services/$serviceId"
      params={{ serviceId: service.id }}
      search={{ deployment: notice.id }}
      className={className}
      title={notice.detail}
      aria-label={notice.detail}
    >
      {content}
    </Link>
  );
}
