import { DotsThreeVerticalIcon } from "@phosphor-icons/react/dist/csr/DotsThreeVertical";
import { PencilSimpleIcon } from "@phosphor-icons/react/dist/csr/PencilSimple";
import { SlidersHorizontalIcon } from "@phosphor-icons/react/dist/csr/SlidersHorizontal";
import { TrashIcon } from "@phosphor-icons/react/dist/csr/Trash";
import { type ReactElement, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { Service } from "@/lib/services";
import { DisplayNameEditor } from "./display-name-editor";
import { ServiceConfigurationDialog } from "./service-configuration-dialog";
import { ServiceDeleteDialog } from "./service-delete-dialog";

type Action = "rename" | "configure" | "delete";
const actions = [
  { id: "rename", label: "Edit name", icon: PencilSimpleIcon },
  { id: "configure", label: "Configure", icon: SlidersHorizontalIcon },
  { id: "delete", label: "Delete service", icon: TrashIcon },
] as const;

export function ServiceActions({
  service,
  children,
  onDeleted,
  canOpen,
  group = false,
}: {
  service: Service;
  children?: ReactElement;
  onDeleted?: () => void;
  canOpen?: () => boolean;
  group?: boolean;
}) {
  const name = group
    ? (service.presentation?.groupName ?? service.name)
    : service.name;
  const [action, setAction] = useState<Action | null>(null);
  function select(next: Action) {
    if (!canOpen || canOpen()) setAction(next);
  }
  return (
    <>
      {children ? (
        <ContextMenu>
          <ContextMenuTrigger render={children} tabIndex={0} />
          <ContextMenuContent aria-label={`Actions for ${name}`}>
            {actions.map(({ id, label, icon: Icon }) => (
              <ContextMenuItem
                key={id}
                disabled={service.deletionPending}
                variant={id === "delete" ? "destructive" : "default"}
                onClick={() => select(id)}
              >
                <Icon aria-hidden="true" />
                {label}
              </ContextMenuItem>
            ))}
          </ContextMenuContent>
        </ContextMenu>
      ) : (
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={`Actions for ${name}`}
              />
            }
          >
            <DotsThreeVerticalIcon aria-hidden="true" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {actions.map(({ id, label, icon: Icon }) => (
              <DropdownMenuItem
                key={id}
                disabled={service.deletionPending}
                className={id === "delete" ? "text-destructive" : undefined}
                onClick={() => select(id)}
              >
                <Icon aria-hidden="true" />
                {label}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
      {action === "rename" && (
        <DisplayNameEditor
          id={service.id}
          name={name}
          group={group}
          open
          hideTrigger
          onOpenChange={() => setAction(null)}
        />
      )}
      {action === "configure" && (
        <ServiceConfigurationDialog
          service={service}
          onClose={() => setAction(null)}
        />
      )}
      {action === "delete" && (
        <ServiceDeleteDialog
          service={service}
          onClose={() => setAction(null)}
          onDeleted={onDeleted}
        />
      )}
    </>
  );
}
