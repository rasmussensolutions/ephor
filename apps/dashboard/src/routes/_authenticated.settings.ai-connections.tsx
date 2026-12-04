import { createFileRoute, useRouter } from "@tanstack/react-router";
import { useEffect, useId, useRef, useState } from "react";
import { ConnectionPermissions } from "@/components/connection-permissions";
import { SettingsPage, SettingsSection } from "@/components/settings-layout";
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
import { api, reauthenticate } from "@/lib/auth";
import { type ConnectionPolicy, readPolicy } from "@/lib/mcp";

interface Data {
  endpoint: string;
  connections: {
    id: string;
    name: string;
    policy: string;
    revoked: number;
    expires_at: number;
  }[];
  operations: {
    id: string;
    name: string;
    tool: string;
    status: string;
    execution: "approval" | "direct";
    expiresAt: number;
    args: Record<string, unknown>;
    commit?: string;
    repository?: string;
    target?: unknown;
  }[];
  authorizations: { id: string; name: string; request: string }[];
}
export const Route = createFileRoute("/_authenticated/settings/ai-connections")(
  {
    head: () => ({ meta: [{ title: "MCP — Ephor" }] }),
    loader: async () => {
      const [data, projects, machines] = await Promise.all([
        api<Data>("/mcp/connections"),
        api<{ projects: { id: string; name: string }[] }>("/projects"),
        api<{ machines: { id: string; name: string }[] }>("/machines"),
      ]);
      return { data, projects: projects.projects, machines: machines.machines };
    },
    component: Connections,
  },
);
function Connections() {
  const { data, projects, machines } = Route.useLoaderData(),
    router = useRouter();
  const [name, setName] = useState("My AI agent"),
    [token, setToken] = useState("");
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const [policy, setPolicy] = useState<ConnectionPolicy>(() =>
    readPolicy(
      projects.map((p) => p.id),
      machines.map((m) => m.id),
    ),
  );
  useEffect(() => {
    const timer = window.setInterval(() => {
      if (!document.hidden && !busy) void router.invalidate();
    }, 10000);
    return () => window.clearInterval(timer);
  }, [router, busy]);
  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError("");
    try {
      await reauthenticate();
      await action();
      await router.invalidate();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Request failed.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <SettingsPage
      title="MCP"
      description="Connect an AI client to this Ephor instance. Access is limited to the permissions you select, and can be revoked at any time."
    >
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <div className="settings-surface space-y-3 rounded-xl p-5 text-sm">
        <p>MCP endpoint</p>
        <code className="block break-all select-all">{data.endpoint}</code>
        <p className="text-muted-foreground">
          Add this URL to a client that supports remote MCP and OAuth, or create
          a token below. Grant access once, then work from chat. Your client
          controls confirmation prompts. Stored secret values cannot be read
          through MCP.
        </p>
      </div>
      <SettingsSection title="Connection permissions">
        <div className="settings-surface space-y-4 rounded-xl p-5">
          <label
            htmlFor="mcp-connection-name"
            className="block space-y-2 text-sm"
          >
            Connection name
            <Input
              id="mcp-connection-name"
              value={name}
              maxLength={80}
              onChange={(e) => setName(e.target.value)}
            />
          </label>
          <ConnectionPermissions
            policy={policy}
            onChange={setPolicy}
            projects={projects}
            machines={machines}
            disabled={busy}
          />
          <p className="text-xs text-muted-foreground">
            New connections expire after 30 days. Project access includes
            services added to those projects later. Deploying code gives that
            workload access to its configured secrets; review repository,
            domains and changes carefully.
          </p>
          <Button
            disabled={busy || !name.trim()}
            onClick={() =>
              void run(async () => {
                const result = await api<{ token: string }>(
                  "/mcp/connections",
                  {
                    name,
                    policy,
                    days: 30,
                  },
                );
                setToken(result.token);
              })
            }
          >
            Create access token
          </Button>
          {token && (
            <div className="space-y-3 rounded-lg border p-4">
              <p className="text-sm">
                Copy this token into your AI client’s secure credential
                settings. It is shown once; do not paste it into chat.
              </p>
              <code className="block break-all select-all text-sm">
                {token}
              </code>
              <Button variant="outline" onClick={() => setToken("")}>
                Hide token
              </Button>
            </div>
          )}
        </div>
      </SettingsSection>
      {data.authorizations.length > 0 && (
        <SettingsSection title="Clients requesting access">
          {data.authorizations.map((a) => (
            <a
              key={a.id}
              className="settings-surface block rounded-xl p-5 text-sm underline"
              href={`/connect/ai?authorization=${encodeURIComponent(a.id)}`}
            >
              Review connection from {a.name}
            </a>
          ))}
        </SettingsSection>
      )}
      <SettingsSection title="Recent operations">
        {!data.operations.length && (
          <p className="px-5 text-sm text-muted-foreground">
            No recent requests. This page refreshes automatically.
          </p>
        )}
        {data.operations.map((o) => (
          <div
            key={o.id}
            className="settings-surface space-y-3 rounded-xl p-5 text-sm"
          >
            <p className="font-medium">
              {o.name} · {o.tool.replaceAll("_", " ")}
            </p>
            <p>
              {o.status} · Expires {new Date(o.expiresAt).toLocaleString()}
            </p>
            {o.tool === "read_logs" && (
              <p className="font-medium text-destructive">
                Log access sends application output to the AI client and
                potentially its model provider. Logs may contain secrets even
                after redaction.
              </p>
            )}
            {o.repository && <p>Repository: {o.repository}</p>}
            {o.commit && <p className="break-all">Commit: {o.commit}</p>}
            <pre className="max-h-80 overflow-auto whitespace-pre-wrap break-all rounded-lg bg-muted p-3 text-xs">
              {JSON.stringify(
                { currentService: o.target, requested: o.args },
                null,
                2,
              )}
            </pre>
            {o.status === "pending" && o.execution === "approval" && (
              <div className="flex gap-2">
                <Button
                  disabled={busy}
                  onClick={() =>
                    void run(async () => {
                      await api("/mcp/decide", { id: o.id, approve: true });
                    })
                  }
                >
                  Approve and execute
                </Button>
                <Button
                  disabled={busy}
                  variant="outline"
                  onClick={() =>
                    void run(async () => {
                      await api("/mcp/decide", { id: o.id, approve: false });
                    })
                  }
                >
                  Deny
                </Button>
              </div>
            )}
          </div>
        ))}
      </SettingsSection>
      <SettingsSection title="Connections">
        {data.connections.map((c) => (
          <div
            key={c.id}
            className="settings-surface space-y-3 rounded-xl p-5 text-sm"
          >
            <p className="font-medium">{c.name}</p>
            <p>
              {c.revoked
                ? "Revoked"
                : `Expires ${new Date(Number(c.expires_at)).toLocaleString()}`}
            </p>
            <div className="space-y-1 text-muted-foreground">
              {(() => {
                const p = JSON.parse(c.policy);
                return (
                  <>
                    <p>
                      Projects:{" "}
                      {p.allProjects
                        ? "All current and future projects"
                        : projects
                            .filter((project) =>
                              p.projectIds.includes(project.id),
                            )
                            .map((project) => project.name)
                            .join(", ") || "No available projects"}
                    </p>
                    <p>
                      Machines:{" "}
                      {p.allMachines
                        ? "All current and future machines"
                        : machines
                            .filter((machine) =>
                              p.machineIds.includes(machine.id),
                            )
                            .map((machine) => machine.name)
                            .join(", ") || "No available machines"}
                    </p>
                    <p>
                      Manage and deploy: {p.manage ? "Allowed" : "Not allowed"}
                    </p>
                    <p>Read logs: {p.logs ? "Allowed" : "Not allowed"}</p>
                    <p>
                      Execution:{" "}
                      {p.execution === "direct"
                        ? "From chat"
                        : "Legacy panel approvals — edit this connection to enable actions from chat"}
                    </p>
                    <p>
                      Repository discovery:{" "}
                      {p.repositories ? "Allowed" : "Not allowed"}
                    </p>
                  </>
                );
              })()}
            </div>
            {!c.revoked && Number(c.expires_at) > Date.now() && (
              <EditConnectionDialog
                connection={c}
                projects={projects}
                machines={machines}
                disabled={busy}
              />
            )}
            {!!c.revoked && (
              <Button
                disabled={busy}
                variant="destructive"
                onClick={() => {
                  if (
                    confirm(
                      `Delete “${c.name}”? Its credentials and recent operation details will be removed. Activity history is retained.`,
                    )
                  )
                    void run(async () => {
                      await api("/mcp/delete", { id: c.id });
                    });
                }}
              >
                Delete connection
              </Button>
            )}
            {!c.revoked && (
              <Button
                disabled={busy}
                variant="outline"
                onClick={() =>
                  void run(async () => {
                    await api("/mcp/revoke", { id: c.id });
                  })
                }
              >
                Revoke access
              </Button>
            )}
          </div>
        ))}
      </SettingsSection>
    </SettingsPage>
  );
}

function connectionDraft(connection: Data["connections"][number]) {
  const saved = JSON.parse(connection.policy) as Partial<ConnectionPolicy>;
  return {
    name: connection.name,
    policy: {
      ...readPolicy(),
      ...saved,
      execution: saved.execution ?? "approval",
    },
    previousName: connection.name,
    previousPolicy: connection.policy,
  };
}

function EditConnectionDialog({
  connection,
  projects,
  machines,
  disabled,
}: {
  connection: Data["connections"][number];
  projects: { id: string; name: string }[];
  machines: { id: string; name: string }[];
  disabled: boolean;
}) {
  const router = useRouter();
  const inputId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(() => connectionDraft(connection));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  return (
    <Dialog
      open={open}
      onOpenChange={(next, details) => {
        if (busy) {
          details.cancel();
          return;
        }
        if (next) {
          setDraft(connectionDraft(connection));
          setError("");
        }
        setOpen(next);
      }}
    >
      <DialogTrigger render={<Button disabled={disabled} variant="outline" />}>
        Edit connection
      </DialogTrigger>
      <DialogContent initialFocus={inputRef} showCloseButton={!busy}>
        <DialogHeader>
          <DialogTitle>Edit connection</DialogTitle>
          <DialogDescription>
            Update the connection name and permissions with your passkey.
          </DialogDescription>
        </DialogHeader>
        <DialogBody>
          <form
            className="space-y-4"
            onSubmit={async (event) => {
              event.preventDefault();
              const name = draft.name.trim();
              if (busy || !name) return;
              setBusy(true);
              setError("");
              try {
                await reauthenticate();
                await api("/mcp/connections/update", {
                  id: connection.id,
                  ...draft,
                  name,
                });
                await router.invalidate();
                setOpen(false);
              } catch (e) {
                setError(e instanceof Error ? e.message : "Request failed.");
              } finally {
                setBusy(false);
              }
            }}
          >
            <label htmlFor={inputId} className="grid gap-2 text-sm">
              Connection name
              <Input
                id={inputId}
                ref={inputRef}
                value={draft.name}
                maxLength={80}
                required
                disabled={busy}
                onChange={(event) =>
                  setDraft((current) => ({
                    ...current,
                    name: event.target.value,
                  }))
                }
              />
            </label>
            <ConnectionPermissions
              policy={draft.policy}
              onChange={(policy) =>
                setDraft((current) => ({ ...current, policy }))
              }
              projects={projects}
              machines={machines}
              disabled={busy}
            />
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
                variant="gradient"
                size="action"
                disabled={busy || !draft.name.trim()}
              >
                {busy ? "Saving…" : "Save changes"}
              </Button>
            </div>
          </form>
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}
