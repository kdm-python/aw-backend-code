import type { MedusaContainer } from "@medusajs/framework/types";
import { Modules } from "@medusajs/framework/utils";
import { refreshWorkerHeartbeat } from "../modules/health/checks";

export default async function workerHeartbeat(container: MedusaContainer) {
  const locking = container.resolve(Modules.LOCKING);
  await refreshWorkerHeartbeat(locking);
}

export const config = {
  name: "andyswatches-worker-heartbeat",
  schedule: "* * * * *",
};
