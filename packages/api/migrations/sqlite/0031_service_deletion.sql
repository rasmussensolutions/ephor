ALTER TABLE ephor_service ADD COLUMN deletion_job TEXT;
CREATE TABLE ephor_service_deletion (
 job_id TEXT PRIMARY KEY, service_id TEXT NOT NULL, machine_id TEXT NOT NULL, created_at BIGINT NOT NULL
);
CREATE TRIGGER ephor_service_cleanup BEFORE DELETE ON ephor_service BEGIN
 UPDATE ephor_backup_job SET plan_id=NULL WHERE plan_id IN (SELECT id FROM ephor_backup_plan WHERE service_id=OLD.id);
 DELETE FROM ephor_backup_plan WHERE service_id=OLD.id;
 DELETE FROM ephor_service_domain WHERE service_id=OLD.id;
 DELETE FROM ephor_build WHERE service_id=OLD.id;
 DELETE FROM ephor_deployment WHERE service_id=OLD.id;
END;
CREATE TRIGGER ephor_deployment_deletion_guard BEFORE INSERT ON ephor_deployment
WHEN EXISTS (SELECT 1 FROM ephor_service s WHERE s.id=NEW.service_id AND s.deletion_job IS NOT NULL AND NOT (NEW.id=s.deletion_job AND NEW.action='stop'))
BEGIN SELECT RAISE(ABORT, 'SERVICE_DELETING'); END;
CREATE TRIGGER ephor_build_deletion_guard BEFORE INSERT ON ephor_build
WHEN EXISTS (SELECT 1 FROM ephor_service s WHERE s.id=NEW.service_id AND s.deletion_job IS NOT NULL)
BEGIN SELECT RAISE(ABORT, 'SERVICE_DELETING'); END;
CREATE TRIGGER ephor_backup_job_deletion_guard BEFORE INSERT ON ephor_backup_job
WHEN EXISTS (SELECT 1 FROM ephor_service s WHERE s.id=NEW.service_id AND s.deletion_job IS NOT NULL)
BEGIN SELECT RAISE(ABORT, 'SERVICE_DELETING'); END;
CREATE TRIGGER ephor_backup_job_missing_service BEFORE INSERT ON ephor_backup_job
WHEN NEW.service_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM ephor_service WHERE id=NEW.service_id)
BEGIN SELECT RAISE(ABORT, 'SERVICE_NOT_FOUND'); END;
