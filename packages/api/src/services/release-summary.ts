import type { Sql } from "../auth/store";
import type { BuildResources } from "./build-resources";
import type { ServiceSecrets } from "./crypto";

export interface ReleaseSummary {
  currentCommit: string | null;
  latest: {
    id: string;
    kind: "build" | "deployment";
    status: string;
    phase: string;
    error: string | null;
    commit: string | null;
    createdAt: number;
    resources: BuildResources | null;
    retryAt: number;
  } | null;
}

// Rank per service, independently of the bounded global history feeds. A later
// successful rollback is an explicit desired revision and clears older failures.
export async function releaseSummaries(
  sql: Sql,
  secrets: ServiceSecrets,
  id?: string,
) {
  const rows = await sql.query<{
    service_id: string;
    current_commit: string | null;
    id: string | null;
    kind: "build" | "deployment";
    status: string;
    phase: string;
    error: string | null;
    source_ref: string | null;
    source: string | null;
    created_at: number;
    resources: string | null;
    retry_at: number;
  }>(
    `WITH attempts AS (
    SELECT b.service_id,b.id,'build' AS kind,b.status,b.phase,b.error,b.source_ref,b.source,b.created_at,b.resources,b.retry_at
    FROM ephor_build b WHERE b.status NOT IN ('cancelled','superseded')
      AND NOT EXISTS (SELECT 1 FROM ephor_deployment d WHERE d.id=b.id)
    UNION ALL
    SELECT service_id,id,'deployment',status,'',error,source_ref,NULL,created_at,NULL,0
    FROM ephor_deployment WHERE action IN ('deploy','rollback','stop') AND status NOT IN ('cancelled','superseded')
  ), ranked AS (
    SELECT *,ROW_NUMBER() OVER (PARTITION BY service_id ORDER BY created_at DESC,id DESC) AS position FROM attempts
  ) SELECT s.id AS service_id,c.source_ref AS current_commit,r.id,r.kind,r.status,r.phase,r.error,r.source_ref,r.source,r.created_at,r.resources,r.retry_at
    FROM ephor_service s LEFT JOIN ephor_deployment c ON c.id=s.current_deployment
    LEFT JOIN ranked r ON r.service_id=s.id AND r.position=1 ${id ? "WHERE s.id=$1" : ""}`,
    id ? [id] : [],
  );
  return new Map(
    await Promise.all(
      rows.map(async (row): Promise<[string, ReleaseSummary]> => {
        // Legacy build sources are encrypted. Only expose the commit, never the source snapshot.
        const commit =
          row.source_ref ??
          (row.id && row.source
            ? ((
                await secrets.open<{ sha?: string }>(
                  `build-source:${row.id}`,
                  row.source,
                )
              ).sha ?? null)
            : null);
        return [
          row.service_id,
          {
            currentCommit: row.current_commit,
            latest: row.id
              ? {
                  id: row.id,
                  kind: row.kind,
                  status: row.status,
                  phase: row.phase,
                  error: row.error,
                  commit,
                  createdAt: Number(row.created_at),
                  resources: row.resources ? JSON.parse(row.resources) : null,
                  retryAt: Number(row.retry_at),
                }
              : null,
          },
        ];
      }),
    ),
  );
}
