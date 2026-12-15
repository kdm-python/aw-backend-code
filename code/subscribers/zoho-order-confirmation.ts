import type { SubscriberArgs, SubscriberConfig } from "@medusajs/framework";

import {
  ContainerRegistrationKeys,
  MedusaError,
  Modules,
} from "@medusajs/framework/utils";

const escapeHtml = (value: unknown): string =>
  String(value ?? "").replace(/[&<>"']/g, (char) => {
    const chars: Record<string, string> = {
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;",
    };
    return chars[char];
  });

console.log("*** [Zoho] Subscriber module loaded ***");

export default async function zohoOrderPlacedHandler({
  event: { data },
  container,
}: SubscriberArgs<{ id: string }>) {
  console.log("********** [Zoho] Handler triggered:", data);

  const query = container.resolve(ContainerRegistrationKeys.QUERY);
  const logger = container.resolve(ContainerRegistrationKeys.LOGGER);
  const notificationService = container.resolve(Modules.NOTIFICATION);
  const orderId = data.id;

  if (!orderId) {
    throw new MedusaError(
      MedusaError.Types.INVALID_DATA,
      "Order placed event is missing an order ID",
    );
  }

  const {
    data: [order],
  } = await query.graph({
    entity: "order",
    fields: [
      "id",
      "display_id",
      "email",
      "currency_code",
      "total",
      "items.*",
      "shipping_address.*",
    ],
    filters: {
      id: orderId,
    },
  });

  if (!order) {
    throw new MedusaError(
      MedusaError.Types.NOT_FOUND,
      `Order ${orderId} not found`,
    );
  }

  if (!order.email) {
    throw new MedusaError(
      MedusaError.Types.INVALID_DATA,
      `Order ${orderId} has no customer email`,
    );
  }

  const customerName = order.shipping_address?.first_name || "Customer";

  const currency = order.currency_code.toUpperCase();

  const formatMoney = (amount: number) =>
    new Intl.NumberFormat("en-GB", {
      style: "currency",
      currency,
    }).format(amount);

  const itemsHtml = (order.items || [])
    .filter((item) => item != null)
    .map(
      (item) => `
      <tr>
        <td style="padding:10px;border-bottom:1px solid #ddd">
          ${escapeHtml(item.title)}
          × ${item.quantity}
        </td>
        <td style="padding:10px;text-align:right;border-bottom:1px solid #ddd">
          ${formatMoney(Number(item.total ?? 0))}
        </td>
      </tr>
    `,
    )
    .join("");

  const html = `
    <!DOCTYPE html>
    <html lang="en">
      <body style="margin:0;background:#f5f5f5;padding:30px 15px;font-family:Arial,sans-serif">
        <div style="max-width:600px;margin:auto;background:white;padding:30px">

          <h1 style="text-align:center;font-size:26px">
            Andy's Watches
          </h1>

          <h2>Thank you for your order!</h2>

          <p>Hi ${escapeHtml(customerName)},</p>

          <p>
            We've received your order and will let you
            know when it's been dispatched.
          </p>

          <h3>Order #${order.display_id}</h3>

          <table style="width:100%;border-collapse:collapse">
            ${itemsHtml}
          </table>

          <p style="text-align:right;font-size:18px">
            <strong>
              Total: ${formatMoney(Number(order.total ?? 0))}
            </strong>
          </p>

          <p>
            If you have any questions, simply reply
            to this email.
          </p>

          <hr style="border:0;border-top:1px solid #ddd">

          <p style="text-align:center;color:#777;font-size:12px">
            Andy's Watches<br>
            andyswatches.com
          </p>
        </div>
      </body>
    </html>
  `;

  const address = order.shipping_address;
  const fullName =
    [address?.first_name, address?.last_name].filter(Boolean).join(" ") ||
    "Customer";
  const shippingAddress = [
    address?.company,
    address?.address_1,
    address?.address_2,
    address?.city,
    address?.province,
    address?.postal_code,
    address?.country_code?.toUpperCase(),
  ]
    .filter(Boolean)
    .join(", ");
  const customerDetails = [
    fullName,
    order.email,
    address?.phone,
    shippingAddress,
  ].filter(Boolean);
  const staffHtml = `
    <!DOCTYPE html>
    <html lang="en">
      <body style="margin:0;background:#f5f5f5;padding:30px 15px;font-family:Arial,sans-serif">
        <div style="max-width:600px;margin:auto;background:white;padding:30px">
          <h1>Andy's Watches</h1>
          <h2>New order #${escapeHtml(order.display_id)}</h2>
          <h3>Customer details</h3>
          <p>${customerDetails.map(escapeHtml).join("<br>")}</p>
          <h3>Order items</h3>
          <table style="width:100%;border-collapse:collapse">${itemsHtml}</table>
          <p style="text-align:right;font-size:18px">
            <strong>Total: ${formatMoney(Number(order.total ?? 0))}</strong>
          </p>
        </div>
      </body>
    </html>
  `;
  const itemsText = (order.items || [])
    .filter((item) => item != null)
    .map(
      (item) =>
        `${item.title} × ${item.quantity}: ${formatMoney(Number(item.total ?? 0))}`,
    )
    .join("\n");
  const staffContent = {
    subject: `Andy's Watches - New order #${order.display_id}`,
    html: staffHtml,
    text: `New order #${order.display_id}\n\nCustomer details:\n${customerDetails.join("\n")}\n\nOrder items:\n${itemsText}\n\nTotal: ${formatMoney(Number(order.total ?? 0))}`,
  };
  const recipients = [
    {
      to: order.email,
      template: "order-confirmation",
      idempotencyKey: `zoho-order-confirmation-${order.id}`,
      content: {
        subject: `Andy's Watches - Order #${order.display_id}`,
        html,
        text: `Hi ${customerName},\n\nThank you for your order #${order.display_id}!\nWe've received your order and will let you know when it's been dispatched.\n\nTotal: ${formatMoney(Number(order.total ?? 0))}\n\nIf you have any questions, simply reply to this email.\n\nAndy's Watches`,
      },
    },
    ...["kyle.marden@yahoo.co.uk", "andy@andyswatches.com"].map((to) => ({
      to,
      template: "order-placed-staff",
      idempotencyKey: `zoho-order-placed-staff-${order.id}-${to}`,
      content: staffContent,
    })),
  ];

  for (const recipient of recipients) {
    const notificationFilter = {
      channel: "email",
      idempotency_key: recipient.idempotencyKey,
    };
    const [existingNotification] =
      await notificationService.listNotifications(notificationFilter);

    if (existingNotification && existingNotification.status !== "failure") {
      continue;
    }

    await notificationService.createNotifications({
      // Reuse the existing ID when retrying a failed notification.
      ...(existingNotification ? { id: existingNotification.id } : {}),
      to: recipient.to,
      channel: "email",
      template: recipient.template,
      content: recipient.content,
      resource_id: order.id,
      resource_type: "order",
      idempotency_key: recipient.idempotencyKey,
    });
  }

  logger.info(`[Zoho Mail] Order emails requested for order ${orderId}`);
}

export const config: SubscriberConfig = {
  event: "order.placed",
};
