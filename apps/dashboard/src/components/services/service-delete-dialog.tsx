import { useRef, useState } from "react";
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
import type { Service } from "@/lib/services";
import { servicesChanged } from "./service-configuration-dialog";

export function ServiceDeleteDialog({
  service,
  onClose,
  onDeleted,
}: {
  service: Service;
  onClose: () => void;
  onDeleted?: () => void;
}) {
  const cancelRef = useRef<HTMLButtonElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  return (
    <Dialog
      open
      onOpenChange={(open, details) => {
        if (!open) {
          if (busy) details.cancel();
          else onClose();
        }
      }}
    >
      <DialogContent
        initialFocus={cancelRef}
        showCloseButton={!busy}
        className="sm:max-w-md"
      >
        <DialogHeader>
          <DialogTitle>Delete {service.name}?</DialogTitle>
          <DialogDescription>
            This removes the service, its configuration, and deployment history
            from Ephor.
          </DialogDescription>
        </DialogHeader>
        <DialogBody>
          <div className="space-y-4 text-sm">
            <p className="text-muted-foreground">
              If it reached the machine, Ephor stops the service and all its
              components before deleting it. An offline machine will finish this
              when it reconnects.
            </p>
            {service.spec.catalog ||
            service.spec.storageVersion ||
            service.spec.volumes?.length ? (
              <p className="text-muted-foreground">
                Volumes and backup files are kept on disk or in backup storage.
                Scheduled backups for this service will stop.
              </p>
            ) : null}
            {error && (
              <p role="alert" className="text-destructive">
                {error}
              </p>
            )}
            <div className="flex justify-end gap-2">
              <Button
                ref={cancelRef}
                variant="raised"
                size="action"
                disabled={busy}
                onClick={onClose}
              >
                Cancel
              </Button>
              <Button
                variant="destructive-gradient"
                size="action"
                disabled={busy}
                onClick={async () => {
                  setBusy(true);
                  setError("");
                  try {
                    await reauthenticate();
                    await api(`/services/${service.id}/delete`, {});
                    servicesChanged();
                    onDeleted?.();
                    onClose();
                  } catch (e) {
                    setError(
                      e instanceof Error
                        ? e.message
                        : "Could not delete service.",
                    );
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                {busy ? "Deleting…" : "Delete service"}
              </Button>
            </div>
          </div>
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}
