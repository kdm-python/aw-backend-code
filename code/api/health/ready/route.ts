import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import { readinessChecks } from "../../../modules/health/checks";

export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const database = req.scope.resolve(ContainerRegistrationKeys.PG_CONNECTION);
  const locking = req.scope.resolve(Modules.LOCKING);
  const checks = await readinessChecks(database, locking);
  const healthy = Object.values(checks).every((value) => value === "ok");

  res.setHeader("Cache-Control", "no-store");
  res.status(healthy ? 200 : 503).json({
    status: healthy ? "ok" : "error",
    service: "medusajs-backend",
    checks,
  });
}
