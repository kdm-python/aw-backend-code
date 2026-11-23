import type { ExecArgs } from "@medusajs/framework/types";
import { MedusaError, Modules } from "@medusajs/framework/utils";
import sendDispatchEmail from "../subscribers/zoho-order-dispatched";

// Retry only a recorded failure. This never creates a fulfillment or shipment,
// and cannot override an Admin decision to suppress the original notification.
export default async function retryDispatchEmail({ container, args }: ExecArgs) {
  const [fulfillmentId] = args;
  if (!fulfillmentId || args.length !== 1) {
    throw new MedusaError(MedusaError.Types.INVALID_DATA, "Pass exactly one fulfillment ID: medusa exec ./src/scripts/retry-dispatch-email.ts ful_...");
  }
  const notifications = container.resolve(Modules.NOTIFICATION);
  const filter = { channel: "email", idempotency_key: `zoho-order-dispatched-${fulfillmentId}` };
  const [existing] = await notifications.listNotifications(filter);
  if (!existing || existing.status !== "failure") {
    throw new MedusaError(MedusaError.Types.NOT_ALLOWED, `No failed dispatch notification exists for fulfillment ${fulfillmentId}; nothing was sent`);
  }
  await sendDispatchEmail({
    event: { name: "shipment.created", data: { id: fulfillmentId } },
    container,
    pluginOptions: {},
  });
}
