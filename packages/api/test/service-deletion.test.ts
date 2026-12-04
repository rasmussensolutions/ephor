import { expect, test } from "bun:test";
import { randomToken } from "../src/auth/store";
import { MachineStore } from "../src/machines/store";
import { Services } from "../src/services/store";
import { enrolled, fixture, timestamp } from "./helpers";

const config = {
  image: "docker.io/library/nginx:stable",
  port: 3000,
  healthPath: "/",
  memoryMb: 256,
  cpus: 0.5,
  environment: {},
};
async function setup() {
  const f = await fixture();
  const machines = new MachineStore(f.sql);
  const machine = await machines.create("test");
  await machines.enroll(machine.token, randomToken());
  const services = new Services(f.sql, f.env.secret);
  const enrollment = await services.issueWorker(machine.id);
  await services.enroll(enrollment, randomToken());
  await services.next(machine.id, 8);
  const service = await services.create(
    {
      machineId: machine.id,
      name: "app",
      domain: "app.example.com",
      spec: config,
    },
    { type: "image" },
  );
  return { ...f, services, machineId: machine.id, serviceId: service.id };
}
async function deploy(f: Awaited<ReturnType<typeof setup>>, succeeded = true) {
  const job = await f.services.queue(f.serviceId, "deploy");
  await f.services.next(f.machineId, 8);
  await f.services.report(f.machineId, {
    id: job.id,
    status: succeeded ? "succeeded" : "failed",
    digest: `docker.io/library/nginx@sha256:${"a".repeat(64)}`,
    error: "HEALTH_CHECK_FAILED",
  });
  return job;
}

test("deletes never-deployed services, queued deployments and failed builds without an online worker", async () => {
  const f = await setup();
  await f.services.queue(f.serviceId, "deploy");
  await f.sql.query(
    "INSERT INTO ephor_build (id,service_id,machine_id,source,config,domains,status,created_at,updated_at) VALUES ($1,$2,$3,'{}','{}','{}','failed',1,1)",
    [crypto.randomUUID(), f.serviceId, f.machineId],
  );
  await f.sql.query("UPDATE ephor_service_worker SET last_seen=0");
  expect(await f.services.delete(f.serviceId)).toEqual({ deleted: true });
  expect(await f.services.list()).toEqual([]);
  expect(await f.sql.query("SELECT * FROM ephor_deployment")).toEqual([]);
  expect(await f.sql.query("SELECT * FROM ephor_build")).toEqual([]);
  expect(await f.sql.query("SELECT * FROM ephor_service_domain")).toEqual([]);
  await f.services.create(
    {
      machineId: f.machineId,
      name: "replacement",
      domain: "app.example.com",
      spec: config,
    },
    { type: "image" },
  );
});

test("failed first deployments stop before deletion, and repeated worker receipts are safe", async () => {
  const f = await setup();
  await deploy(f, false);
  expect(await f.services.delete(f.serviceId)).toEqual({ deleted: false });
  const [service] = await f.services.list();
  expect(service?.deletionPending).toBe(true);
  await expect(f.services.queue(f.serviceId, "deploy")).rejects.toThrow(
    "SERVICE_DELETING",
  );
  const stop = await f.services.next(f.machineId, 8);
  expect(stop?.action).toBe("stop");
  expect(await f.services.delete(f.serviceId)).toEqual({ deleted: false });
  await f.services.report(f.machineId, { id: stop?.id, status: "succeeded" });
  await f.services.report(f.machineId, { id: stop?.id, status: "succeeded" });
  expect(await f.services.list()).toEqual([]);
});

test("offline deletion remains queued beyond ordinary job expiry and uses the deployed configuration", async () => {
  const f = await setup();
  await deploy(f);
  await f.services.configure(f.serviceId, {
    spec: { ...config, image: "docker.io/library/redis:7" },
  });
  await f.sql.query("UPDATE ephor_service_worker SET last_seen=0");
  await f.services.delete(f.serviceId);
  const row = await f.services.get(f.serviceId, true);
  await f.sql.query("UPDATE ephor_deployment SET created_at=1 WHERE id=$1", [
    row.deletion_job,
  ]);
  await expect(f.services.cancel(row.deletion_job)).rejects.toThrow(
    "DEPLOYMENT_NOT_QUEUED",
  );
  const job = await f.services.next(f.machineId, 8);
  if (!row.deletion_job) throw new Error("Deletion must have a cleanup job");
  expect(job?.id).toBe(row.deletion_job);
  expect(job?.spec.image).toBe(
    `docker.io/library/nginx@sha256:${"a".repeat(64)}`,
  );
});

test("running deployments block deletion and failed cleanup can be retried", async () => {
  const f = await setup();
  const job = await f.services.queue(f.serviceId, "deploy");
  await f.services.next(f.machineId, 8);
  await expect(f.services.delete(f.serviceId)).rejects.toThrow(
    "SERVICE_DELETE_BUSY",
  );
  expect((await f.services.get(f.serviceId)).deletion_job).toBeNull();
  await f.services.report(f.machineId, { id: job.id, status: "failed" });
  await f.services.delete(f.serviceId);
  const stop = await f.services.next(f.machineId, 8);
  await f.services.report(f.machineId, { id: stop?.id, status: "failed" });
  expect((await f.services.get(f.serviceId)).deletion_job).toBeNull();
  await f.services.delete(f.serviceId);
  const retry = await f.services.next(f.machineId, 8);
  expect(retry?.id).not.toBe(stop?.id);
  await f.services.report(f.machineId, { id: retry?.id, status: "succeeded" });
  expect(await f.services.list()).toEqual([]);
});

test("worker polling recovers interrupted deletion admission and finalization", async () => {
  const f = await setup();
  await deploy(f);
  const jobId = crypto.randomUUID();
  await f.sql.query("UPDATE ephor_service SET deletion_job=$1 WHERE id=$2", [
    jobId,
    f.serviceId,
  ]);
  const stop = await f.services.next(f.machineId, 8);
  expect(stop?.id).toBe(jobId);
  // Simulate process loss after the stop receipt was committed but before deletion.
  await f.sql.query(
    "UPDATE ephor_deployment SET status='succeeded' WHERE id=$1",
    [jobId],
  );
  await f.services.next(f.machineId, 8);
  expect(await f.services.list()).toEqual([]);
});

test("database admission fences late deployment, build and backup requests during deletion", async () => {
  const f = await setup();
  await deploy(f);
  await f.services.delete(f.serviceId);
  await expect(
    f.sql.query(
      "INSERT INTO ephor_deployment (id,service_id,machine_id,action,spec,status,created_at,updated_at) VALUES ($1,$2,$3,'deploy','{}','queued',1,1)",
      [crypto.randomUUID(), f.serviceId, f.machineId],
    ),
  ).rejects.toThrow("SERVICE_DELETING");
  await expect(
    f.sql.query(
      "INSERT INTO ephor_build (id,service_id,machine_id,source,config,domains,status,created_at,updated_at) VALUES ($1,$2,$3,'{}','{}','{}','queued',1,1)",
      [crypto.randomUUID(), f.serviceId, f.machineId],
    ),
  ).rejects.toThrow("SERVICE_DELETING");
  await expect(
    f.sql.query(
      "INSERT INTO ephor_backup_job (id,machine_id,service_id,destination_id,action,payload,status,created_at,updated_at) VALUES ($1,$2,$3,$4,'backup','{}','queued',1,1)",
      [crypto.randomUUID(), f.machineId, f.serviceId, crypto.randomUUID()],
    ),
  ).rejects.toThrow("SERVICE_DELETING");
});

test("cleanup removes project membership and backup schedule while retaining backup receipts", async () => {
  const f = await setup();
  const destination = crypto.randomUUID(),
    plan = crypto.randomUUID(),
    backup = crypto.randomUUID(),
    project = crypto.randomUUID();
  await f.sql.query(
    "INSERT INTO ephor_backup_destination (id,name,config,checked_machine,check_password,created_at) VALUES ($1,'backup','{}',$2,'password',1)",
    [destination, f.machineId],
  );
  await f.sql.query(
    "INSERT INTO ephor_backup_plan (id,service_id,destination_id,password,frequency,hour,next_run,created_at) VALUES ($1,$2,$3,'password','daily',0,1,1)",
    [plan, f.serviceId, destination],
  );
  await f.sql.query(
    "INSERT INTO ephor_backup_job (id,machine_id,service_id,plan_id,destination_id,action,payload,status,created_at,updated_at) VALUES ($1,$2,$3,$4,$5,'backup','encrypted-receipt','succeeded',1,1)",
    [backup, f.machineId, f.serviceId, plan, destination],
  );
  await f.sql.query(
    "INSERT INTO ephor_project (id,name,created_at) VALUES ($1,'project',1)",
    [project],
  );
  await f.sql.query(
    "INSERT INTO ephor_project_service (project_id,service_id) VALUES ($1,$2)",
    [project, f.serviceId],
  );
  await f.sql.query(
    "UPDATE ephor_backup_job SET status='running' WHERE id=$1",
    [backup],
  );
  await expect(f.services.delete(f.serviceId)).rejects.toThrow(
    "SERVICE_DELETE_BUSY",
  );
  await f.sql.query(
    "UPDATE ephor_backup_job SET status='succeeded' WHERE id=$1",
    [backup],
  );
  await f.services.delete(f.serviceId);
  expect(await f.sql.query("SELECT * FROM ephor_project_service")).toEqual([]);
  expect(await f.sql.query("SELECT * FROM ephor_backup_plan")).toEqual([]);
  const [receipt] = await f.sql.query(
    "SELECT payload,plan_id FROM ephor_backup_job WHERE id=$1",
    [backup],
  );
  expect(receipt).toEqual({ payload: "encrypted-receipt", plan_id: null });
});

test("delete endpoint requires owner authentication, same origin and a fresh passkey", async () => {
  const f = await enrolled();
  const path = `/services/${crypto.randomUUID()}/delete`;
  expect(
    (
      await f.app.request(`/api${path}`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: "http://localhost:3100",
        },
        body: "{}",
      })
    ).status,
  ).toBe(401);
  expect(
    (await f.browser.request(path, {}, { origin: "https://evil.example" }))
      .status,
  ).toBe(403);
  await f.sql.query('UPDATE "session" SET "createdAt"=$1', [
    timestamp(Date.now() - 600000),
  ]);
  expect((await f.browser.request(path, {})).status).toBe(403);
});

test("never-deployed services can be removed after the machine is revoked", async () => {
  const f = await setup();
  await f.sql.query("UPDATE ephor_machine SET state='revoked' WHERE id=$1", [
    f.machineId,
  ]);
  expect(await f.services.delete(f.serviceId)).toEqual({ deleted: true });
  expect(await f.services.list()).toEqual([]);
});

test("owner can delete an undeployed service through the authenticated endpoint", async () => {
  const f = await enrolled();
  const machines = new MachineStore(f.sql);
  const machine = await machines.create("http-test");
  await machines.enroll(machine.token, randomToken());
  const services = new Services(f.sql, f.env.secret);
  const service = await services.create(
    { machineId: machine.id, name: "never deployed", spec: config },
    { type: "image" },
  );
  const response = await f.browser.request(
    `/services/${service.id}/delete`,
    {},
  );
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ deleted: true });
  expect((await f.browser.request(`/services/${service.id}`)).status).toBe(404);
});
