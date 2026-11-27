import { MedusaError } from "@medusajs/framework/utils";
import workerHeartbeatJob, {
  config as workerHeartbeatConfig,
} from "../../../jobs/worker-heartbeat";
import { GET as readyEndpoint } from "../../../api/health/ready/route";
import { GET as workerEndpoint } from "../../../api/health/worker/route";
import {
  readinessChecks,
  refreshWorkerHeartbeat,
  workerHeartbeatStatus,
  WORKER_HEARTBEAT_KEY,
  WORKER_HEARTBEAT_OWNER,
  WORKER_HEARTBEAT_TTL_SECONDS,
} from "../checks";

function services() {
  const database = { raw: jest.fn(async () => undefined) };
  const locking = {
    execute: jest.fn(async (_key, job) => job()),
    acquire: jest.fn(async () => undefined),
    release: jest.fn(async () => true),
  };
  return { database, locking };
}

function response() {
  const res = {
    setHeader: jest.fn(),
    status: jest.fn(),
    json: jest.fn(),
  };
  res.status.mockReturnValue(res);
  return res;
}

it("reports PostgreSQL and Redis independently", async () => {
  const { database, locking } = services();
  expect(await readinessChecks(database, locking)).toEqual({
    database: "ok",
    redis: "ok",
  });
  database.raw.mockRejectedValueOnce(new Error("database unavailable"));
  expect(await readinessChecks(database, locking)).toEqual({
    database: "error",
    redis: "ok",
  });
  locking.execute.mockRejectedValueOnce(new Error("redis unavailable"));
  expect(await readinessChecks(database, locking)).toEqual({
    database: "ok",
    redis: "error",
  });
  expect(database.raw).toHaveBeenCalledWith("select 1");
});

it("renews a worker-owned heartbeat with a bounded lifetime", async () => {
  const { locking } = services();
  await refreshWorkerHeartbeat(locking);
  expect(locking.acquire).toHaveBeenCalledWith(WORKER_HEARTBEAT_KEY, {
    ownerId: WORKER_HEARTBEAT_OWNER,
    expire: WORKER_HEARTBEAT_TTL_SECONDS,
  });
});

it("runs the heartbeat every minute through the worker job loader", async () => {
  const { locking } = services();
  const container = { resolve: jest.fn(() => locking) };
  await workerHeartbeatJob(container as any);
  expect(workerHeartbeatConfig).toEqual({
    name: "andyswatches-worker-heartbeat",
    schedule: "* * * * *",
  });
  expect(locking.acquire).toHaveBeenCalledWith(WORKER_HEARTBEAT_KEY, {
    ownerId: WORKER_HEARTBEAT_OWNER,
    expire: WORKER_HEARTBEAT_TTL_SECONDS,
  });
});

it("treats a conflicting heartbeat lock as a live worker", async () => {
  const { locking } = services();
  locking.acquire.mockRejectedValueOnce(
    new MedusaError(MedusaError.Types.CONFLICT, "heartbeat is owned"),
  );
  expect(await workerHeartbeatStatus(locking)).toBe("ok");
  expect(locking.release).not.toHaveBeenCalled();
});

it("reports a missing heartbeat and releases its probe lock", async () => {
  const { locking } = services();
  expect(await workerHeartbeatStatus(locking)).toBe("missing");
  expect(locking.release).toHaveBeenCalledWith(
    WORKER_HEARTBEAT_KEY,
    expect.objectContaining({ ownerId: expect.stringMatching(/^health-probe:/) }),
  );
});

it("does not mistake a Redis failure for a live worker", async () => {
  const { locking } = services();
  locking.acquire.mockRejectedValueOnce(new Error("redis unavailable"));
  await expect(workerHeartbeatStatus(locking)).rejects.toThrow(
    "redis unavailable",
  );
});

it("uses HTTP 200 for healthy checks and 503 for failures", async () => {
  const { database, locking } = services();
  const req = {
    scope: {
      resolve: jest.fn((key) =>
        String(key).includes("pg_connection") ? database : locking,
      ),
    },
  };
  const readyResponse = response();
  await readyEndpoint(req as any, readyResponse as any);
  expect(readyResponse.status).toHaveBeenCalledWith(200);

  database.raw.mockRejectedValueOnce(new Error("database unavailable"));
  const failedReadyResponse = response();
  await readyEndpoint(req as any, failedReadyResponse as any);
  expect(failedReadyResponse.status).toHaveBeenCalledWith(503);

  locking.acquire.mockRejectedValueOnce(
    new MedusaError(MedusaError.Types.CONFLICT, "heartbeat is owned"),
  );
  const workerResponse = response();
  await workerEndpoint(req as any, workerResponse as any);
  expect(workerResponse.status).toHaveBeenCalledWith(200);

  const missingWorkerResponse = response();
  await workerEndpoint(req as any, missingWorkerResponse as any);
  expect(missingWorkerResponse.status).toHaveBeenCalledWith(503);
});
