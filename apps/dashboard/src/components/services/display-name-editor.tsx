import { PencilSimpleIcon } from "@phosphor-icons/react/dist/csr/PencilSimple";
import { useId, useRef, useState } from "react";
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
import { Input } from "@/components/ui/input";
import { savePresentation } from "@/lib/service-presentation";

export function DisplayNameEditor({
  id,
  name,
  component,
  group = false,
  open: controlledOpen,
  onOpenChange,
  hideTrigger = false,
}: {
  id: string;
  name: string;
  component?: string;
  group?: boolean;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  hideTrigger?: boolean;
}) {
  const inputId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [internalOpen, setInternalOpen] = useState(false),
    [draft, setDraft] = useState(name),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const open = controlledOpen ?? internalOpen;
  const setOpen = onOpenChange ?? setInternalOpen;
  const nextName = draft.trim();
  const canSave = !busy && nextName !== "" && nextName !== name;
  return (
    <Dialog
      open={open}
      onOpenChange={(next, details) => {
        if (busy) {
          details.cancel();
          return;
        }
        if (next) {
          setDraft(name);
          setError("");
        }
        setOpen(next);
      }}
    >
      {!hideTrigger && (
        <DialogTrigger
          render={
            <Button
              variant="ghost"
              className="text-muted-foreground hover:text-foreground"
              size="icon-sm"
              aria-label={`Rename ${name}`}
              title="Change display name"
            />
          }
        >
          <PencilSimpleIcon aria-hidden="true" />
        </DialogTrigger>
      )}
      <DialogContent
        className="sm:max-w-md"
        initialFocus={inputRef}
        showCloseButton={!busy}
      >
        <DialogHeader>
          <DialogTitle>
            {component
              ? "Rename component"
              : group
                ? "Rename group"
                : "Rename service"}
          </DialogTitle>
          <DialogDescription>
            Choose a display name for Ephor.
          </DialogDescription>
        </DialogHeader>
        <DialogBody>
          <form
            className="space-y-4"
            onSubmit={async (event) => {
              event.preventDefault();
              if (!canSave) return;
              setBusy(true);
              setError("");
              try {
                await savePresentation(
                  id,
                  component
                    ? { component: { id: component, name: nextName } }
                    : group
                      ? { groupName: nextName }
                      : { name: nextName },
                );
                setOpen(false);
              } catch (e) {
                setError(
                  e instanceof Error ? e.message : "Could not save name.",
                );
              } finally {
                setBusy(false);
              }
            }}
          >
            <label htmlFor={inputId} className="grid gap-2 text-sm font-medium">
              Display name
              <Input
                id={inputId}
                ref={inputRef}
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
                autoComplete="off"
                maxLength={80}
                required
                disabled={busy}
              />
            </label>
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
                disabled={busy}
                onClick={() => setOpen(false)}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                size="action"
                variant="gradient"
                disabled={!canSave}
              >
                {busy ? "Saving…" : "Save name"}
              </Button>
            </div>
          </form>
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}
