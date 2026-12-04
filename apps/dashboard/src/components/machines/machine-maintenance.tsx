import type { Machine, MachineList } from "@ephor/api/machines";
import type { MaintenanceStatus } from "@ephor/api/maintenance";
import { ArrowCircleUpIcon } from "@phosphor-icons/react/dist/csr/ArrowCircleUp";
import { StackIcon } from "@phosphor-icons/react/dist/csr/Stack";
import { WrenchIcon } from "@phosphor-icons/react/dist/csr/Wrench";
import { useId, useState } from "react";
import { SettingsRow } from "@/components/settings-layout";
import { StatusIndicator } from "@/components/status-indicator";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { LayeredCard } from "@/components/ui/layered-card";
import { Select } from "@/components/ui/select";
import { api, reauthenticate } from "@/lib/auth";
import { requestMachineUpdate } from "@/lib/machine-update";
import { CopyEnrollmentCommand, EnrollmentCommand } from "./enrollment-command";

const components = [
  ["monitoring", "Monitoring"],
  ["deployments", "Deployments & backups"],
  ["security", "Security collection"],
  ["protections", "Protection management"],
  ["updater", "Updater"],
] as const;
export function MachineMaintenance({
  machine,
  releaseInfo,
  job,
  refresh,
}: {
  machine: Machine;
  releaseInfo: MachineList["releaseInfo"];
  job: NonNullable<MachineList["updates"]>[number] | undefined;
  refresh: () => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [blocked, setBlocked] = useState(false);
  const installed = machine.maintenance?.components ?? [];
  const fresh = Number(machine.updaterSeen) > Date.now() - 180000;
  const shared = machine.maintenance?.protocol === 3;
  const ready =
    shared && fresh && machine.updaterKey === releaseInfo?.publicKey;
  const latest = releaseInfo?.release;
  const policy = machine.maintenance?.policy ?? "manual";
  const pinnedVersion = machine.maintenance?.pinnedVersion;
  const pinned = policy === "pinned" && pinnedVersion !== latest?.version;
  const compatible =
    latest?.updaterProtocol === 3 &&
    !!latest.artifacts[machine.telemetry?.arch as "x86_64" | "aarch64"];
  const newerComponent = installed.some(
    (c) =>
      c.installed &&
      c.version &&
      latest &&
      compare(c.version, latest.version) > 0,
  );
  const needsUpdate = installed.some(
    (c) =>
      c.installed &&
      latest &&
      (c.version !== latest.version || c.buildId !== latest.buildId),
  );
  const active =
    !!job &&
    (["queued", "downloading", "installing"].includes(job.status) ||
      (job.status === "expired" && job.install_started === 1));
  const canUpdate =
    !busy &&
    !active &&
    ready &&
    compatible &&
    needsUpdate &&
    !pinned &&
    !newerComponent &&
    machine.status === "online";
  const installedVersion = shared
    ? installed.find((component) => component.id === "monitoring")?.version
    : undefined;
  const releaseStatus = !releaseInfo?.configured
    ? "Configure a signed release source in panel Updates."
    : !shared
      ? "Run setup or repair to migrate to the shared Ephor binary."
      : !fresh
        ? "Waiting for the updater to report. Component statuses may be stale."
        : machine.updaterKey !== releaseInfo.publicKey
          ? "The machine’s signing key differs from the panel’s."
          : !compatible
            ? "No compatible signed release is available for this machine."
            : newerComponent
              ? "An installed component is newer than this release. Downgrades are blocked."
              : needsUpdate
                ? `Ephor ${latest?.version} is available.`
                : `All installed components match Ephor ${latest?.version}.`;
  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await action();
      await refresh();
    } catch (e) {
      setError(
        e instanceof Error
          ? e.message
          : "Maintenance failed. Please try again.",
      );
    } finally {
      setBusy(false);
    }
  }
  function updateMachine(waitForIdle = false) {
    void run(async () => {
      const queued = await requestMachineUpdate({
        waitForIdle,
        preflight: async () => {
          const status = await api<MaintenanceStatus>(
            `/machines/${encodeURIComponent(machine.id)}/maintenance/status`,
          );
          if (!waitForIdle) setBlocked(status.busy);
          return status;
        },
        confirm: () =>
          confirm(
            waitForIdle
              ? `Queue Ephor ${latest?.version} on “${machine.name}” after current jobs finish? New jobs wait for this update. Authorization expires after 15 minutes if work does not finish. Application containers keep running; Ephor helpers briefly restart. A failed health check restores the previous components.`
              : `Update all installed Ephor components on “${machine.name}” to ${latest?.version}? Helpers briefly restart. Protection blocking may need to be enabled again afterward. A failed health check restores the previous components.`,
          ),
        authenticate: reauthenticate,
        queue: (wait) =>
          api("/machines/updates", {
            id: machine.id,
            wholeMachine: true,
            ...(waitForIdle ? { waitForIdle: wait } : {}),
          }),
      });
      if (!queued) return;
      if (waitForIdle) setBlocked(false);
      setNotice(
        waitForIdle
          ? "Update queued. Current jobs will finish before installation. The request expires after 15 minutes."
          : "Ephor update queued.",
      );
    });
  }
  return (
    <div className="grid gap-4 xl:grid-cols-2">
      <LayeredCard
        title={
          <>
            <ArrowCircleUpIcon aria-hidden="true" className="size-4 shrink-0" />
            Ephor updates
          </>
        }
        bodyClassName="@container divide-y px-4 *:flex-1"
      >
        <SettingsRow
          compact
          title="Installed version"
          description={
            <>
              <span className="font-medium text-foreground">
                {installedVersion ? (
                  <>
                    Ephor <span className="font-mono">{installedVersion}</span>
                  </>
                ) : shared ? (
                  "Awaiting report"
                ) : (
                  "Migration required"
                )}
              </span>
              <span className="block">{releaseStatus}</span>
            </>
          }
          control={
            <Button
              variant="raised"
              size="action"
              disabled={busy || !releaseInfo?.configured}
              onClick={() =>
                void run(async () => {
                  await api("/machines/updates/check", {});
                  setNotice("Release check complete.");
                })
              }
            >
              Check for updates
            </Button>
          }
        />
        <SettingsRow
          compact
          title="Update policy"
          description={
            policy === "pinned"
              ? `Keeping ${pinnedVersion ? `Ephor ${pinnedVersion}` : "the installed version"}. Change this policy to upgrade.`
              : policy === "automatic"
                ? "Installs signed releases when idle. Failed updates need a manual retry. Check protection blocking after a restart."
                : "Updates require your approval and passkey."
          }
          control={
            <Select
              aria-label="Update policy"
              className="w-full @sm:w-48"
              value={policy}
              disabled={busy || active || !ready}
              options={[
                { value: "manual", label: "Ask before updating" },
                { value: "automatic", label: "Update when idle" },
                { value: "pinned", label: "Keep installed version" },
              ]}
              onValueChange={(next) => {
                void run(async () => {
                  await reauthenticate();
                  await api("/machines/maintenance/policy", {
                    id: machine.id,
                    policy: next,
                  });
                  setNotice("Update policy saved.");
                });
              }}
            />
          }
        />
        <SettingsRow
          compact
          title="Update this machine"
          description={
            machine.status !== "online"
              ? "The machine must be online to update."
              : "Ephor helpers briefly restart. Hosted applications keep running."
          }
          control={
            <div className="flex flex-wrap gap-2 @sm:flex-col @sm:items-end">
              <Button
                variant="gradient"
                size="action"
                disabled={!canUpdate}
                aria-label="Update Ephor on this machine"
                onClick={() => updateMachine()}
              >
                Update Ephor
              </Button>
              {blocked && !active && (
                <Button
                  variant="raised"
                  size="action"
                  disabled={!canUpdate}
                  onClick={() => updateMachine(true)}
                >
                  Queue after current jobs
                </Button>
              )}
            </div>
          }
        >
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          {notice && (
            <p role="status" className="text-sm text-muted-foreground">
              {notice}
            </p>
          )}
        </SettingsRow>
        {job && (
          <SettingsRow
            compact
            title="Last update"
            description={
              <>
                <span className="font-mono">Ephor {job.version}</span>
                {(job.status === "expired" || job.error) && (
                  <span className="block">
                    {job.status === "expired"
                      ? "Completion unknown. Inspect the machine before retrying."
                      : job.error}
                  </span>
                )}
              </>
            }
            control={
              <div role="status">
                <StatusIndicator
                  status={
                    job.status === "succeeded"
                      ? "Updated"
                      : job.status === "rolled_back"
                        ? "Rolled back"
                        : job.status.replaceAll("_", " ")
                  }
                  tone={
                    job.status === "succeeded"
                      ? "healthy"
                      : active
                        ? "busy"
                        : "neutral"
                  }
                />
              </div>
            }
          />
        )}
      </LayeredCard>
      <LayeredCard
        title={
          <>
            <StackIcon aria-hidden="true" className="size-4 shrink-0" />
            Machine components
          </>
        }
        bodyClassName="px-4"
      >
        <ul className="flex flex-1 flex-col divide-y">
          {components.map(([id, label]) => {
            const component = installed.find((item) => item.id === id);
            const running = Boolean(
              fresh && component?.installed && component.active,
            );
            const status = !component
              ? "Setup required"
              : !fresh
                ? "Last reported"
                : !component.installed
                  ? "Not installed"
                  : running
                    ? id === "updater"
                      ? "Ready"
                      : "Running"
                    : "Stopped";
            return (
              <li
                key={id}
                className="flex flex-1 items-center justify-between gap-3 py-3.5"
              >
                <span className="min-w-0 text-sm font-medium">{label}</span>
                <StatusIndicator
                  status={status}
                  tone={running ? "healthy" : "neutral"}
                />
              </li>
            );
          })}
        </ul>
      </LayeredCard>
      <div className="xl:col-span-2">
        <LayeredCard
          title={
            <>
              <WrenchIcon aria-hidden="true" className="size-4 shrink-0" />
              Setup & repair
            </>
          }
          bodyClassName="@container px-4"
        >
          <SettingsRow
            compact
            title="Setup command"
            description={
              !releaseInfo?.maintenanceAvailable
                ? "Setup requires a panel bundle with the unified maintenance build."
                : "Install or repair Ephor’s helpers on the enrolled Linux machine."
            }
            control={
              <MachineSetupDialog
                machineId={machine.id}
                disabled={
                  busy ||
                  active ||
                  !machine.enrolledAt ||
                  machine.status === "revoked" ||
                  !releaseInfo?.configured ||
                  !releaseInfo.maintenanceAvailable
                }
                refresh={refresh}
              />
            }
          />
        </LayeredCard>
      </div>
    </div>
  );
}

function MachineSetupDialog({
  machineId,
  disabled,
  refresh,
}: {
  machineId: string;
  disabled: boolean;
  refresh: () => Promise<void>;
}) {
  const checkboxId = useId();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [protections, setProtections] = useState(false);
  const [error, setError] = useState("");
  const [command, setCommand] = useState<{
    command: string;
    expiresAt: number;
  } | null>(null);

  async function generateCommand() {
    setBusy(true);
    setError("");
    setCommand(null);
    try {
      await reauthenticate();
      setCommand(
        await api("/machines/maintenance/setup", {
          id: machineId,
          protections,
        }),
      );
      await refresh();
    } catch (e) {
      setError(
        e instanceof Error
          ? e.message
          : "Could not generate the setup command.",
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next, details) => {
        if (busy) {
          details.cancel();
          return;
        }
        if (next) {
          setProtections(false);
          setCommand(null);
          setError("");
        }
        setOpen(next);
      }}
    >
      <DialogTrigger
        render={<Button variant="raised" size="action" disabled={disabled} />}
      >
        Get setup or repair command
      </DialogTrigger>
      <DialogContent showCloseButton={!busy}>
        <DialogHeader>
          <DialogTitle>Setup or repair Ephor</DialogTitle>
          <DialogDescription>
            Run this on the enrolled machine with sudo access. The command
            installs or repairs the updater, deployment worker, and security
            collector.
          </DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-4">
          {!command && (
            <div className="flex items-start gap-3 rounded-lg border p-3">
              <Checkbox
                id={checkboxId}
                className="mt-0.5"
                checked={protections}
                disabled={busy || disabled}
                onCheckedChange={setProtections}
              />
              <div className="space-y-1">
                <label
                  htmlFor={checkboxId}
                  className="block text-sm font-medium"
                >
                  Enable protection management
                </label>
                <p className="text-xs text-muted-foreground">
                  Automatic OS updates, reboots, and firewall blocking require
                  separate setup.
                </p>
              </div>
            </div>
          )}
          {command && (
            <div className="space-y-3">
              <p className="text-sm text-muted-foreground">
                Wait for current machine jobs to finish. Run this command before{" "}
                {new Date(command.expiresAt).toLocaleTimeString()}.
              </p>
              <EnrollmentCommand command={command.command} />
            </div>
          )}
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <div className="flex flex-wrap justify-end gap-2">
            <Button
              variant="raised"
              size="action"
              disabled={busy}
              onClick={() => setOpen(false)}
            >
              {command ? "Done" : "Cancel"}
            </Button>
            {command ? (
              <CopyEnrollmentCommand
                command={command.command}
                onCopyError={setError}
              />
            ) : (
              <Button
                variant="gradient"
                size="action"
                disabled={busy || disabled}
                onClick={() => void generateCommand()}
              >
                {busy ? "Generating…" : "Generate command"}
              </Button>
            )}
          </div>
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}

function compare(a: string, b: string) {
  const aa = a.split(".").map(Number),
    bb = b.split(".").map(Number);
  for (let i = 0; i < 3; i++) {
    const diff = (aa[i] ?? 0) - (bb[i] ?? 0);
    if (diff) return diff;
  }
  return 0;
}
