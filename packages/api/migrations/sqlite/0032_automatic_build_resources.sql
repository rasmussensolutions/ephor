-- Resource admission is retryable; queued jobs do not hold the worker lock.
ALTER TABLE ephor_build ADD COLUMN retry_at BIGINT NOT NULL DEFAULT 0;
ALTER TABLE ephor_build ADD COLUMN wait_started_at BIGINT;
ALTER TABLE ephor_build ADD COLUMN attempts INTEGER NOT NULL DEFAULT 0;
ALTER TABLE ephor_build ADD COLUMN oom_retries INTEGER NOT NULL DEFAULT 0;
ALTER TABLE ephor_build ADD COLUMN required_memory_mb INTEGER NOT NULL DEFAULT 512;
ALTER TABLE ephor_build ADD COLUMN peak_memory_mb INTEGER NOT NULL DEFAULT 0;
ALTER TABLE ephor_build ADD COLUMN resources TEXT;
ALTER TABLE ephor_build ADD COLUMN resource_key TEXT;
ALTER TABLE ephor_build ADD COLUMN source_ref TEXT;
CREATE INDEX ephor_build_resource_history ON ephor_build(service_id,resource_key,created_at);
-- Existing services explicitly switch to automatic resources; encrypted historical
-- snapshots are retained and are ignored by protocol-9 resource admission.
UPDATE ephor_service SET source=json_set(json_remove(source,'$.buildMemoryMb','$.buildCpus'),'$.buildResources','auto') WHERE json_extract(source,'$.type')='github';
