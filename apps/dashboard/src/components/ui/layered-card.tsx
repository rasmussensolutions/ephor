import { cn } from "cn";
import type { ReactNode } from "react";

export function LayeredCard({
  title,
  children,
  bodyClassName,
}: {
  title: ReactNode;
  children: ReactNode;
  bodyClassName?: string;
}) {
  return (
    <div
      data-slot="layered-card"
      className="flex min-w-0 flex-col overflow-hidden rounded-lg bg-transparent ring-1 ring-border"
    >
      <h2 className="flex items-center gap-2 px-4 py-2 text-sm font-medium text-muted-foreground">
        {title}
      </h2>
      <div
        data-slot="layered-card-body"
        className={cn(
          "relative flex flex-1 flex-col rounded-lg bg-card ring-1 ring-border",
          bodyClassName,
        )}
      >
        {children}
      </div>
    </div>
  );
}
