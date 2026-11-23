import type { SubscriberArgs, SubscriberConfig } from "@medusajs/framework";
import { ContainerRegistrationKeys, MedusaError, Modules } from "@medusajs/framework/utils";

const escapeHtml = (value: unknown): string => String(value ?? "").replace(
  /[&<>"']/g,
  (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]!,
);

// Admin-entered URLs must never introduce executable links into an email.
const webUrl = (value: unknown): string | undefined => {
  if (typeof value !== "string") return;
  try {
    const url = new URL(value);
    if (["https:", "http:"].includes(url.protocol)) return url.href;
  } catch { /* Omit malformed or relative URLs. */ }
};

type ShipmentCreatedData = { id: string; no_notification?: boolean };

export default async function zohoOrderDispatchedHandler({
  event: { data }, container,
}: SubscriberArgs<ShipmentCreatedData>) {
  const logger = container.resolve(ContainerRegistrationKeys.LOGGER);
  if (data.no_notification) {
    logger.info(`[Zoho Mail] Dispatch notification suppressed for fulfillment ${data.id}`);
    return;
  }
  if (!data.id) throw new MedusaError(MedusaError.Types.INVALID_DATA, "Shipment event has no fulfillment ID");

  const query = container.resolve(ContainerRegistrationKeys.QUERY);
  const notifications = container.resolve(Modules.NOTIFICATION);
  const locking = container.resolve(Modules.LOCKING);
  const idempotencyKey = `zoho-order-dispatched-${data.id}`;

  // Production uses the shared Redis locking provider. Hold the lock across
  // both the persistent notification check and SMTP send, including retries.
  await locking.execute(idempotencyKey, async () => {
    const filter = { channel: "email", idempotency_key: idempotencyKey };
    const [existing] = await notifications.listNotifications(filter);
    if (existing && existing.status !== "failure") {
      logger.info(`[Zoho Mail] Dispatch already requested for fulfillment ${data.id}`);
      return;
    }

    // Medusa 2.17.0 createOrderShipmentWorkflow emits the fulfillment ID.
    const { data: [fulfillment] } = await query.graph({
      entity: "fulfillment",
      fields: [
        "id", "shipped_at", "canceled_at", "items.*", "labels.*", "order.id",
      ],
      filters: { id: data.id },
    });
    if (!fulfillment?.order?.id) {
      throw new MedusaError(MedusaError.Types.NOT_FOUND, `No order linked to fulfillment ${data.id}`);
    }
    if (!fulfillment.shipped_at || fulfillment.canceled_at) {
      throw new MedusaError(MedusaError.Types.INVALID_DATA, `Fulfillment ${data.id} is not an active shipment`);
    }

    const { data: [order] } = await query.graph({
      entity: "order",
      fields: [
        "id", "display_id", "email", "items.*", "shipping_address.first_name",
        "shipping_address.last_name", "billing_address.first_name", "billing_address.last_name",
        "items.variant.inventory_items.inventory.id",
        "items.variant.inventory_items.required_quantity",
      ],
      filters: { id: fulfillment.order.id },
    });
    if (!order) throw new MedusaError(MedusaError.Types.NOT_FOUND, `Order ${fulfillment.order.id} not found`);
    if (!order.email) throw new MedusaError(MedusaError.Types.INVALID_DATA, `Order ${order.id} has no customer email`);

    // Match core's shipment quantity calculation: a kit can have multiple
    // inventory rows per purchased line, and must not appear multiple times.
    const orderItems = (order.items || []).filter((item) => item != null);
    const lineIds = [...new Set(fulfillment.items.map((item) => item.line_item_id))];
    const shippedItems = lineIds.map((id) => {
      const item = orderItems.find((entry) => entry.id === id);
      const shipped = fulfillment.items.find((entry) => entry.line_item_id === id)!;
      if (!item) throw new MedusaError(MedusaError.Types.INVALID_DATA, `Shipment item ${id} is missing from order ${order.id}`);
      const inventoryItems = item.variant?.inventory_items;
      const required = inventoryItems?.length
        ? Number(inventoryItems.find((entry) => entry?.inventory?.id === shipped.inventory_item_id)?.required_quantity)
        : 1;
      const quantity = Number(shipped.quantity) / required;
      if (!Number.isFinite(quantity) || quantity <= 0) {
        throw new MedusaError(MedusaError.Types.INVALID_DATA, `Invalid shipped quantity for item ${id}`);
      }
      const options = item.variant_title || item.subtitle;
      const title = [item.title, options && options !== "Default variant" && options !== item.title ? options : null]
        .filter(Boolean).join(" — ");
      return { id, title, quantity, thumbnail: webUrl(item.thumbnail) };
    });
    if (!shippedItems.length) throw new MedusaError(MedusaError.Types.INVALID_DATA, `Fulfillment ${data.id} has no shipped items`);
    const partial = orderItems.some((item) =>
      (shippedItems.find((entry) => entry.id === item.id)?.quantity ?? 0) < Number(item.quantity),
    );
    const addressName = (address: typeof order.shipping_address) =>
      [address?.first_name, address?.last_name].filter(Boolean).join(" ").trim();
    const name = addressName(order.shipping_address) || addressName(order.billing_address) || "Customer";
    const reference = `#${order.display_id}`;
    const message = partial ? "Part of your order has been dispatched." : "Your order has been dispatched.";
    const tracking = (fulfillment.labels || []).filter((label) => label.tracking_number || webUrl(label.tracking_url));
    const trackingHtml = tracking.map((label) => {
      const url = webUrl(label.tracking_url);
      return `<p>Tracking${label.tracking_number ? `: ${escapeHtml(label.tracking_number)}` : ""}${url ? ` — <a href="${escapeHtml(url)}">Track your parcel</a>` : ""}</p>`;
    }).join("");
    const itemsHtml = shippedItems.map((item) => `<tr>
      <td style="padding:10px;border-bottom:1px solid #ddd">${item.thumbnail ? `<img src="${escapeHtml(item.thumbnail)}" alt="" width="64" style="vertical-align:middle;margin-right:12px">` : ""}${escapeHtml(item.title)}</td>
      <td style="padding:10px;border-bottom:1px solid #ddd;text-align:right">× ${item.quantity}</td>
    </tr>`).join("");
    const html = `<!DOCTYPE html><html lang="en"><body style="margin:0;background:#f5f5f5;padding:30px 15px;font-family:Arial,sans-serif">
      <div style="max-width:600px;margin:auto;background:white;padding:30px">
        <h1 style="text-align:center;font-size:26px">Andy's Watches</h1>
        <h2>${message}</h2><p>Hi ${escapeHtml(name)},</p>
        <p>${message} Here are the items in this shipment:</p>
        <h3>Order ${escapeHtml(reference)}</h3>
        <table style="width:100%;border-collapse:collapse" aria-label="Dispatched items">${itemsHtml}</table>
        ${trackingHtml}<p>If you have any questions, simply reply to this email.</p>
        <hr style="border:0;border-top:1px solid #ddd">
        <p style="text-align:center;color:#777;font-size:12px">Andy's Watches<br>andyswatches.com</p>
      </div></body></html>`;
    const text = [
      `Hi ${name},`, `Order ${reference}`, message, "Items in this shipment:",
      ...shippedItems.map((item) => `${item.title} × ${item.quantity}`),
      ...tracking.map((label) => [label.tracking_number && `Tracking: ${label.tracking_number}`, webUrl(label.tracking_url)].filter(Boolean).join("\n")),
      "If you have any questions, simply reply to this email.", "Andy's Watches",
    ].join("\n\n");

    await notifications.createNotifications({
      // Reuse the failed ID: required by Medusa 2.17.0 on notification retry.
      ...(existing ? { id: existing.id } : {}),
      to: order.email, channel: "email", template: "order-dispatched",
      content: { subject: `Andy's Watches - Order ${reference} dispatched`, html, text },
      resource_id: order.id, resource_type: "order", idempotency_key: idempotencyKey,
    });
    logger.info(`[Zoho Mail] Dispatch email accepted for order ${order.id}, fulfillment ${data.id}`);
  }, { timeout: 120 });
}

export const config: SubscriberConfig = {
  event: "shipment.created",
  context: { subscriberId: "zoho-order-dispatched" },
};
