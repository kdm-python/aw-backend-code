import type { SubscriberArgs, SubscriberConfig } from "@medusajs/framework";
import { ContainerRegistrationKeys, MedusaError } from "@medusajs/framework/utils";

type OrderOrPaymentEvent = { id: string };

console.log("*** [Royal Mail] Subscriber module loaded");

export default async function royalMailOrderHandler({
  event,
  container,
}: SubscriberArgs<OrderOrPaymentEvent>) {
  const logger = container.resolve(ContainerRegistrationKeys.LOGGER);
  const { id } = event.data;
  logger.info(`[Royal Mail] ${event.name} received: ${id}`);

  if (process.env.ROYAL_MAIL_ENABLED !== "true") {
    logger.info(`[Royal Mail] Subscriber disabled. Skipping ${event.name} ${id}`);
    return;
  }

  const url = process.env.RM_INTEGRATION_URL?.replace(/\/+$/, "");
  const key = process.env.INTEGRATION_API_KEY;
  if (!url || !key) {
    throw new MedusaError(MedusaError.Types.INVALID_DATA, "Royal Mail integration configuration missing");
  }
  if (!id) {
    throw new MedusaError(MedusaError.Types.INVALID_DATA, `${event.name} is missing an ID`);
  }

  const query = container.resolve(ContainerRegistrationKeys.QUERY);
  let orderId: string | undefined = id;
  if (event.name === "payment.captured") {
    const { data: payments } = await query.graph({
      entity: "payment",
      fields: ["id", "payment_collection.order.id"],
      filters: { id },
    });
    orderId = payments[0]?.payment_collection?.order?.id;
    if (!orderId) {
      // Stripe's webhook can finish before the order-to-payment link is visible.
      throw new MedusaError(MedusaError.Types.NOT_FOUND, `No order linked to captured payment ${id} yet`);
    }
  }

  if (!orderId) throw new MedusaError(MedusaError.Types.NOT_FOUND, `No order linked to ${event.name} ${id} yet`);

  const { data: orders } = await query.graph({
    entity: "order",
    fields: ["id", "total", "payment_collections.amount", "payment_collections.captured_amount", "payment_collections.payments.id", "payment_collections.payments.captured_at"],
    filters: { id: orderId },
  });
  const order = orders[0];
  if (!order) {
    throw new MedusaError(MedusaError.Types.NOT_FOUND, `Order ${orderId} is not available yet`);
  }
  const captured = order.payment_collections?.some((collection) =>
    collection &&
    Number(collection.amount) > 0 &&
    Number(collection.captured_amount) >= Number(collection.amount) &&
    collection.payments?.some((payment) => Boolean(payment?.captured_at))
  );
  if (!captured) {
    logger.warn(`[Royal Mail] Order ${orderId} has no fully captured payment; export deferred`);
    // A later payment.captured event can retry this order. Retries also cover
    // the short interval between order.placed and the capture becoming visible.
    throw new MedusaError(MedusaError.Types.UNEXPECTED_STATE, `Payment for order ${orderId} is not fully captured yet`);
  }

  const endpoint = `${url}/orders`;
  logger.info(`[Royal Mail] Sending captured order ${orderId} to ${endpoint}`);
  let response: Response;
  try {
    response = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Integration-Key": key },
      body: JSON.stringify({ order_id: orderId }),
      signal: AbortSignal.timeout(90000),
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    logger.error(`[Royal Mail] Connection failed for order ${orderId}: ${message}`);
    throw new MedusaError(MedusaError.Types.UNEXPECTED_STATE, `Royal Mail integration connection failed: ${message}`);
  }
  if (!response.ok) {
    const responseBody = await response.text();
    logger.error(`[Royal Mail] HTTP ${response.status} for order ${orderId}: ${responseBody}`);
    throw new MedusaError(MedusaError.Types.UNEXPECTED_STATE, `Royal Mail integration returned HTTP ${response.status}`);
  }
  logger.info(`[Royal Mail] Order ${orderId} accepted by integration service`);
}

export const config: SubscriberConfig = {
  event: ["order.placed", "payment.captured"],
};
