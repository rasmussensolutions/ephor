ALTER TABLE ephor_service ADD COLUMN deletion_job TEXT;
CREATE TABLE ephor_service_deletion (
 job_id TEXT PRIMARY KEY, service_id TEXT NOT NULL, machine_id TEXT NOT NULL, created_at BIGINT NOT NULL
);
CREATE FUNCTION ephor_service_cleanup() RETURNS TRIGGER AS $$
BEGIN
 UPDATE ephor_backup_job SET plan_id=NULL WHERE plan_id IN (SELECT id FROM ephor_backup_plan WHERE service_id=OLD.id);
 DELETE FROM ephor_backup_plan WHERE service_id=OLD.id;
 DELETE FROM ephor_service_domain WHERE service_id=OLD.id;
 DELETE FROM ephor_build WHERE service_id=OLD.id;
 DELETE FROM ephor_deployment WHERE service_id=OLD.id;
 RETURN OLD;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER ephor_service_cleanup BEFORE DELETE ON ephor_service FOR EACH ROW EXECUTE FUNCTION ephor_service_cleanup();
CREATE FUNCTION ephor_deployment_deletion_guard() RETURNS TRIGGER AS $$
DECLARE pending TEXT;
BEGIN
 SELECT deletion_job INTO pending FROM ephor_service WHERE id=NEW.service_id FOR UPDATE;
 IF pending IS NOT NULL AND NOT (NEW.id=pending AND NEW.action='stop') THEN
  RAISE EXCEPTION 'SERVICE_DELETING';
 END IF;
 RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER ephor_deployment_deletion_guard BEFORE INSERT ON ephor_deployment FOR EACH ROW EXECUTE FUNCTION ephor_deployment_deletion_guard();
CREATE FUNCTION ephor_build_deletion_guard() RETURNS TRIGGER AS $$
DECLARE pending TEXT;
BEGIN
 SELECT deletion_job INTO pending FROM ephor_service WHERE id=NEW.service_id FOR UPDATE;
 IF pending IS NOT NULL THEN
  RAISE EXCEPTION 'SERVICE_DELETING';
 END IF;
 RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER ephor_build_deletion_guard BEFORE INSERT ON ephor_build FOR EACH ROW EXECUTE FUNCTION ephor_build_deletion_guard();
CREATE FUNCTION ephor_backup_job_deletion_guard() RETURNS TRIGGER AS $$
DECLARE pending TEXT;
BEGIN
 SELECT deletion_job INTO pending FROM ephor_service WHERE id=NEW.service_id FOR UPDATE;
 IF NEW.service_id IS NOT NULL AND NOT FOUND THEN
  RAISE EXCEPTION 'SERVICE_NOT_FOUND';
 END IF;
 IF pending IS NOT NULL THEN
  RAISE EXCEPTION 'SERVICE_DELETING';
 END IF;
 RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER ephor_backup_job_deletion_guard BEFORE INSERT ON ephor_backup_job FOR EACH ROW EXECUTE FUNCTION ephor_backup_job_deletion_guard();
