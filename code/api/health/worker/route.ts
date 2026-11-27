import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { Modules } from "@medusajs/framework/utils";
import { workerHeartbeatStatus } from "../../../modules/health/checks";

export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const locking = req.scope.resolve(Modules.LOCKING);
  let redis: "ok" | "error" = "ok";
  let worker: "ok" | "missing" | "unknown";

  try {
    worker = await workerHeartbeatStatus(locking);
  } catch {
    redis = "error";
    worker = "unknown";
  }

  const healthy = redis === "ok" && worker === "ok";
  res.setHeader("Cache-Control", "no-store");
  res.status(healthy ? 200 : 503).json({
    status: healthy ? "ok" : "error",
    service: "medusajs-worker",
    checks: { redis, worker },
  });
}
