import type { Machine } from "@ephor/api/machines";
import { PROVIDER_SUGGESTIONS } from "@ephor/api/providers";
import { CaretDownIcon } from "@phosphor-icons/react/dist/csr/CaretDown";
import { SlidersHorizontalIcon } from "@phosphor-icons/react/dist/csr/SlidersHorizontal";
import { useState } from "react";
import { ProviderLabel } from "@/components/provider-label";
import { SettingsRow } from "@/components/settings-layout";
import { Autocomplete } from "@/components/ui/autocomplete";
import { Button } from "@/components/ui/button";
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
export function MachineSettings({
  machine,
  busy,
  saveProvider,
}: {
  machine: Machine;
  busy: boolean;
  saveProvider: (provider: string | null) => Promise<void>;
}) {
  const metrics = machine.telemetry;
  const provider = machine.providerOverride ?? metrics?.hosting?.provider;
  return (
    <LayeredCard
      title={
        <>
          <SlidersHorizontalIcon
            aria-hidden="true"
            className="size-4 shrink-0"
          />
          Machine settings
        </>
      }
      bodyClassName="@container divide-y px-4"
    >
      <SettingsRow
        title="Hosting provider"
        description={
          provider ? (
            <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <ProviderLabel name={provider} />
              <span>
                {machine.providerOverride
                  ? "Manual override"
                  : "Detected automatically"}
              </span>
            </span>
          ) : (
            "No provider detected"
          )
        }
        control={
          <ProviderSettings
            machine={machine}
            save={saveProvider}
            disabled={busy || machine.status === "revoked"}
          />
        }
      />
      <details className="group">
        <summary className="flex cursor-pointer list-none items-center justify-between gap-3 rounded-sm py-3.5 text-sm font-medium focus-visible:outline-2 focus-visible:outline-ring [&::-webkit-details-marker]:hidden">
          Machine details
          <CaretDownIcon
            aria-hidden="true"
            className="size-4 text-muted-foreground group-open:rotate-180"
          />
        </summary>
        <dl className="grid gap-5 border-t py-4 text-sm sm:grid-cols-2 lg:grid-cols-3">
          {[
            ["Hostname", metrics?.hostname ?? "Not reported"],
            [
              "Region / zone",
              [metrics?.hosting?.region, metrics?.hosting?.zone]
                .filter(Boolean)
                .join(" / ") || "Not reported",
            ],
            ["Daemon", metrics?.agentVersion ?? "Not reported"],
            [
              "Operating system",
              metrics ? `${metrics.os} · ${metrics.arch}` : "Not reported",
            ],
            ["Added", new Date(machine.createdAt).toLocaleString()],
            [
              "Last report",
              machine.lastSeen
                ? new Date(machine.lastSeen).toLocaleString()
                : "Never",
            ],
          ].map(([label, value]) => (
            <div key={label} className="min-w-0">
              <dt className="text-xs text-muted-foreground">{label}</dt>
              <dd className="mt-1 wrap-anywhere">{value}</dd>
            </div>
          ))}
        </dl>
      </details>
    </LayeredCard>
  );
}

function ProviderSettings({
  machine,
  save,
  disabled,
}: {
  machine: Machine;
  save: (provider: string | null) => Promise<void>;
  disabled: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [manual, setManual] = useState(machine.providerOverride !== null);
  const [value, setValue] = useState(machine.providerOverride ?? "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const hosting = machine.telemetry?.hosting;
  const nextProvider = manual ? value.trim() : null;
  const canSave =
    !disabled &&
    !saving &&
    nextProvider !== "" &&
    nextProvider !== machine.providerOverride;
  return (
    <Dialog
      open={open}
      onOpenChange={(next, details) => {
        if (saving) {
          details.cancel();
          return;
        }
        if (next) {
          setManual(machine.providerOverride !== null);
          setValue(machine.providerOverride ?? "");
          setError("");
        }
        setOpen(next);
      }}
    >
      <DialogTrigger
        render={<Button variant="raised" size="action" disabled={disabled} />}
      >
        Edit provider
      </DialogTrigger>
      <DialogContent className="sm:max-w-md" showCloseButton={!saving}>
        <DialogHeader>
          <DialogTitle>Hosting provider</DialogTitle>
          <DialogDescription>
            Choose how Ephor identifies this machine’s provider.
          </DialogDescription>
        </DialogHeader>
        <DialogBody>
          <form
            className="space-y-4"
            onSubmit={async (event) => {
              event.preventDefault();
              if (!canSave) return;
              setSaving(true);
              setError("");
              try {
                await save(nextProvider);
                setOpen(false);
              } catch (error) {
                setError(
                  error instanceof Error
                    ? error.message
                    : "Could not save provider.",
                );
              } finally {
                setSaving(false);
              }
            }}
          >
            <Select
              aria-label="Provider mode"
              className="w-full"
              value={manual ? "manual" : "automatic"}
              disabled={disabled || saving}
              onValueChange={(next) => setManual(next === "manual")}
              options={[
                { value: "automatic", label: "Detect automatically" },
                { value: "manual", label: "Set manually" },
              ]}
            />
            {manual ? (
              <Autocomplete
                aria-label="Provider name"
                value={value}
                disabled={disabled || saving}
                required
                maxLength={60}
                placeholder="e.g. netcup"
                items={PROVIDER_SUGGESTIONS}
                onValueChange={setValue}
              />
            ) : (
              <p className="text-sm text-muted-foreground">
                {hosting
                  ? `Detected provider: ${hosting.provider}`
                  : !machine.telemetry
                    ? "Detection starts after the first machine report."
                    : machine.telemetry.hosting === undefined
                      ? "Automatic detection requires daemon 0.1.2 or later."
                      : "No provider detected."}
              </p>
            )}
            {error && (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            )}
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="raised"
                size="action"
                disabled={saving}
                onClick={() => setOpen(false)}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                variant="gradient"
                size="action"
                disabled={!canSave}
              >
                {saving ? "Saving…" : "Save provider"}
              </Button>
            </div>
          </form>
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}
