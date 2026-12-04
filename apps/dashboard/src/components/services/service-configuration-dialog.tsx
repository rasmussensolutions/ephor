import type { MachineList } from "@ephor/api/machines";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { api, reauthenticate } from "@/lib/auth";
import { apiKey, queryClient } from "@/lib/query";
import { type Service, type ServiceList, serviceStatus } from "@/lib/services";
import { CatalogDetails } from "./catalog-details";
import { ServiceDomains } from "./service-domains";
import { ServiceForm } from "./service-form";

export function servicesChanged() {
  void queryClient().invalidateQueries({ queryKey: ["api"] });
  window.dispatchEvent(new Event("ephor:services-changed"));
}

export function ServiceConfigurationDialog({
  service,
  onClose,
}: {
  service: Service;
  onClose: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [domains, setDomains] = useState(false);
  const query = useQuery({
    queryKey: ["service-configuration", service.id],
    queryFn: async () => {
      const [data, machines] = await Promise.all([
        api<ServiceList>(`/services/${service.id}`),
        api<MachineList>("/machines"),
      ]);
      return { data, machines: machines.machines };
    },
    staleTime: 0,
    gcTime: 0,
    refetchOnWindowFocus: false,
  });
  const current = query.data?.data.services.find(
    (item) => item.id === service.id,
  );
  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError("");
    try {
      await reauthenticate();
      await action();
      await query.refetch();
      servicesChanged();
    } catch (e) {
      setError(
        e instanceof Error ? e.message : "Could not save configuration.",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog
      open
      disablePointerDismissal
      onOpenChange={(open, details) => {
        if (!open) {
          if (busy) details.cancel();
          else onClose();
        }
      }}
    >
      <DialogContent
        showCloseButton={!busy}
        className="h-[min(44rem,calc(100dvh-2rem))] sm:max-w-lg [&>[data-slot=dialog-surface]]:flex-1"
      >
        <DialogHeader>
          <DialogTitle className="wrap-anywhere">
            Configure {service.name}
          </DialogTitle>
          <DialogDescription>
            {service.spec.catalog
              ? "Manage this app’s template settings."
              : "Changes apply to the next deployment."}
          </DialogDescription>
        </DialogHeader>
        <DialogBody className="flex flex-1 flex-col overflow-hidden pb-0 sm:pb-0">
          {query.isPending ? (
            <p role="status" className="text-sm text-muted-foreground">
              Loading configuration…
            </p>
          ) : query.isError ? (
            <div className="space-y-4 pb-5">
              <p role="alert" className="text-sm text-destructive">
                {query.error.message}
              </p>
              <Button variant="raised" onClick={() => void query.refetch()}>
                Try again
              </Button>
            </div>
          ) : current?.deletionPending ? (
            <p className="pb-5 text-sm text-muted-foreground">
              This service is being deleted.
            </p>
          ) : current && query.data ? (
            current.spec.catalog ? (
              <div className="min-h-0 flex-1 space-y-5 overflow-y-auto overscroll-contain pb-5">
                {error && (
                  <p role="alert" className="text-sm text-destructive">
                    {error}
                  </p>
                )}
                {domains ? (
                  <>
                    <Button variant="ghost" onClick={() => setDomains(false)}>
                      Back
                    </Button>
                    <ServiceDomains
                      service={current}
                      addresses={
                        query.data.machines.find(
                          (m) => m.id === current.machineId,
                        )?.telemetry?.ipAddresses ?? []
                      }
                      visible
                      showNotice={false}
                      running={
                        serviceStatus(current, query.data.data) === "Running"
                      }
                      onOpen={() => {}}
                    />
                  </>
                ) : (
                  <CatalogDetails
                    service={current}
                    busy={
                      busy ||
                      query.data.data.deployments.some(
                        (d) =>
                          d.service_id === current.id &&
                          ["queued", "running"].includes(d.status),
                      )
                    }
                    recoveryRequired={
                      serviceStatus(current, query.data.data) ===
                      "Recovery required"
                    }
                    run={run}
                    onOpenDomains={() => setDomains(true)}
                    onAction={(action, backupId) =>
                      run(async () => {
                        await api(`/services/${current.id}/action`, {
                          action,
                          backupId,
                        });
                      })
                    }
                  />
                )}
              </div>
            ) : (
              <ServiceForm
                service={current}
                machines={query.data.machines}
                fixedSource
                className="flex min-h-0 flex-1 flex-col outline-none"
                onBusyChange={setBusy}
                onSaved={async () => {
                  await queryClient().invalidateQueries({
                    queryKey: apiKey(`/services/${service.id}`),
                  });
                  servicesChanged();
                  onClose();
                }}
              />
            )
          ) : (
            <p role="alert" className="pb-5 text-sm">
              Service unavailable.
            </p>
          )}
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}
