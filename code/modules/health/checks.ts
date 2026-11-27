import { randomUUID } from "node:crypto";
import { MedusaError } from "@medusajs/framework/utils";

export const WORKER_HEARTBEAT_KEY = "andyswatches:health:worker";
export const WORKER_HEARTBEAT_OWNER = "andyswatches-worker";
export const WORKER_HEARTBEAT_TTL_SECONDS = 180;
export const HEALTH_CHECK_TIMEOUT_MS = 3_000;

type DatabaseConnection = {
  raw: (statement: string) => Promise<unknown>;
};

type LockingService = {
  execute: <T>(
    key: string,
    job: () => Promise<T>,
    options?: { timeout?: number },
  ) => Promise<T>;
  acquire: (
    key: string,
    options?: { ownerId?: string; expire?: number },
  ) => Promise<void>;
  release: (
    key: string,
    options?: { ownerId?: string },
  ) => Promise<boolean>;
};

export async function withTimeout<T>(promise: Promise<T>): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error("Health check timed out")),
      HEALTH_CHECK_TIMEOUT_MS,
    );
  });
  try {
    return await Promise.race([promise, timeout]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function result(check: () => Promise<unknown>): Promise<"ok" | "error"> {
  try {
    await withTimeout(check());
    return "ok";
  } catch {
    return "error";
  }
}

export async function readinessChecks(
  database: DatabaseConnection,
  locking: LockingService,
) {
  const [databaseStatus, redisStatus] = await Promise.all([
    result(() => database.raw("select 1")),
    result(() =>
      locking.execute(
        `andyswatches:health:redis:${randomUUID()}`,
        async () => undefined,
        { timeout: 2 },
      ),
    ),
  ]);
  return { database: databaseStatus, redis: redisStatus };
}

export async function refreshWorkerHeartbeat(locking: LockingService) {
  await locking.acquire(WORKER_HEARTBEAT_KEY, {
    ownerId: WORKER_HEARTBEAT_OWNER,
    expire: WORKER_HEARTBEAT_TTL_SECONDS,
  });
}

export async function workerHeartbeatStatus(
  locking: LockingService,
): Promise<"ok" | "missing"> {
  const probeOwner = `health-probe:${randomUUID()}`;
  try {
    await withTimeout(
      locking.acquire(WORKER_HEARTBEAT_KEY, {
        ownerId: probeOwner,
        expire: 5,
      }),
    );
  } catch (error) {
    if (
      error instanceof MedusaError &&
      error.type === MedusaError.Types.CONFLICT
    ) {
      return "ok";
    }
    throw error;
  }
  await locking.release(WORKER_HEARTBEAT_KEY, { ownerId: probeOwner });
  return "missing";
}
