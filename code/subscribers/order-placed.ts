import type { SubscriberArgs, SubscriberConfig } from "@medusajs/framework";

import {
  ContainerRegistrationKeys,
  MedusaError,
} from "@medusajs/framework/utils";

type PaymentCapturedData = {
  id: string;
};

console.log("*** [Royal Mail] Subscriber module loaded");

export default async function royalMailOrderHandler({
  event: { data },
  container,
}: SubscriberArgs<PaymentCapturedData>) {
  const logger = container.resolve(ContainerRegistrationKeys.LOGGER);

  const paymentId = data.id;

  logger.info(`*** [Royal Mail] Payment captured event: ${paymentId}`);

  // Feature flag
  if (process.env.ROYAL_MAIL_ENABLED !== "true") {
    logger.info(
      `[Royal Mail] Subscriber disabled. Skipping payment ${paymentId}`,
    );
    return;
  }

  // Integration configuration
  const url = process.env.RM_INTEGRATION_URL?.replace(/\/+$/, "");
  const key = process.env.INTEGRATION_API_KEY;

  if (!url || !key) {
    throw new MedusaError(
      MedusaError.Types.INVALID_DATA,
      "Royal Mail integration configuration missing",
    );
  }

  // Resolve the order associated with this payment
  const query = container.resolve(ContainerRegistrationKeys.QUERY);

  const { data: payments } = await query.graph({
    entity: "payment",
    fields: ["id", "payment_collection.order.id"],
    filters: {
      id: paymentId,
    },
  });

  const orderId = payments[0]?.payment_collection?.order?.id;

  if (!orderId) {
    throw new MedusaError(
      MedusaError.Types.NOT_FOUND,
      `No order found for captured payment ${paymentId}`,
    );
  }

  logger.info(`[Royal Mail] Payment ${paymentId} belongs to order ${orderId}`);

  const endpoint = `${url}/orders`;

  logger.info(`[Royal Mail] Sending order ${orderId} to ${endpoint}`);

  let response: Response;

  try {
    response = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Integration-Key": key,
      },
      body: JSON.stringify({
        order_id: orderId,
      }),
      signal: AbortSignal.timeout(10000),
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);

    logger.error(
      `[Royal Mail] Connection failed for order ${orderId}: ${message}`,
    );

    throw new MedusaError(
      MedusaError.Types.UNEXPECTED_STATE,
      `Royal Mail integration connection failed: ${message}`,
    );
  }

  if (!response.ok) {
    const responseBody = await response.text();

    logger.error(
      `[Royal Mail] HTTP ${response.status} for order ${orderId}: ${responseBody}`,
    );

    throw new MedusaError(
      MedusaError.Types.UNEXPECTED_STATE,
      `Royal Mail integration returned HTTP ${response.status}`,
    );
  }

  logger.info(`[Royal Mail] Order ${orderId} accepted by integration service`);
}

export const config: SubscriberConfig = {
  event: "payment.captured",
};
