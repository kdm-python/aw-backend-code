import handler, { config } from "../../../subscribers/zoho-order-dispatched";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import ZohoMailProvider from "../service";
import nodemailer from "nodemailer";
import retryDispatchEmail from "../../../scripts/retry-dispatch-email";

jest.mock("nodemailer", () => ({ __esModule: true, default: { createTransport: jest.fn() } }));

function setup(existing?: { id: string; status: string }) {
  const order = {
    id: "order_123", display_id: 1001, email: "buyer@example.com",
    shipping_address: { first_name: "Andy &", last_name: "Smith" },
    billing_address: { first_name: "Billing", last_name: "Name" },
    items: [{ id: "orli_1", title: "Oil <special>", variant_title: "30ml / With oilers", subtitle: "", quantity: 2, thumbnail: "https://example.com/item.png", variant: { inventory_items: [] as any[] } }],
  };
  const fulfillment = {
    id: "ful_123", shipped_at: "2026-11-22", canceled_at: null as string | null,
    order: { id: order.id },
    items: [{ line_item_id: "orli_1", quantity: 2, inventory_item_id: "i_1" }],
    labels: [{ tracking_number: "TRACK123", tracking_url: "https://example.com/track?a=1&b=2" }],
  };
  const query = { graph: jest.fn(async ({ entity }) => ({ data: [entity === "fulfillment" ? fulfillment : order] })) };
  let record = existing;
  const notifications = {
    listNotifications: jest.fn(async () => record ? [record] : []),
    createNotifications: jest.fn(async () => { record = { id: "noti_new", status: "success" }; }),
  };
  let tail = Promise.resolve();
  const locking = { execute: jest.fn((_key, job) => {
    const result = tail.then(job);
    tail = result.catch(() => undefined);
    return result;
  }) };
  const logger = { info: jest.fn() };
  const services = {
    [ContainerRegistrationKeys.QUERY]: query, [ContainerRegistrationKeys.LOGGER]: logger,
    [Modules.NOTIFICATION]: notifications, [Modules.LOCKING]: locking,
  };
  const args = { event: { data: { id: "ful_123", no_notification: false } }, container: { resolve: (key) => services[key] } } as unknown as Parameters<typeof handler>[0];
  return { args, order, fulfillment, query, notifications, locking };
}

it("subscribes to the installed shipment event and resolves fulfillment before order", async () => {
  expect(config.event).toBe("shipment.created");
  const { args, query, notifications, locking } = setup();
  await handler(args);
  expect(query.graph).toHaveBeenNthCalledWith(1, expect.objectContaining({ entity: "fulfillment", filters: { id: "ful_123" } }));
  expect(query.graph).toHaveBeenNthCalledWith(2, expect.objectContaining({ entity: "order", filters: { id: "order_123" } }));
  expect(locking.execute).toHaveBeenCalledWith("zoho-order-dispatched-ful_123", expect.any(Function), { timeout: 120 });
  expect(notifications.createNotifications).toHaveBeenCalledWith(expect.objectContaining({
    to: "buyer@example.com", template: "order-dispatched", resource_id: "order_123",
    idempotency_key: "zoho-order-dispatched-ful_123",
    content: expect.objectContaining({
      subject: "Andy's Watches - Order #1001 dispatched",
      html: expect.stringContaining("Andy &amp; Smith"),
      text: expect.stringContaining("Oil <special> — 30ml / With oilers × 2"),
    }),
  }));
  const content = (notifications.createNotifications.mock.calls[0] as any)[0].content;
  expect(content.html).toContain("Oil &lt;special&gt;");
  expect(content.html).toContain("a=1&amp;b=2");
  expect(content.text).toContain("TRACK123");
  expect(content.text).toContain("\n\n");
  expect(content.text).not.toContain("\\n");
});

it("honours notifications disabled without requesting a notification", async () => {
  const { args, query, notifications } = setup();
  args.event.data.no_notification = true;
  await handler(args);
  expect(query.graph).not.toHaveBeenCalled();
  expect(notifications.createNotifications).not.toHaveBeenCalled();
});

it.each(["success", "pending"])("does not resend a %s notification", async (status) => {
  const { args, notifications } = setup({ id: "noti_123", status });
  await handler(args);
  expect(notifications.createNotifications).not.toHaveBeenCalled();
});

it("serializes concurrent duplicate events and subsequent replays", async () => {
  const { args, notifications } = setup();
  await Promise.all([handler(args), handler(args)]);
  await handler(args);
  expect(notifications.createNotifications).toHaveBeenCalledTimes(1);
});

it("reuses failed notification IDs and propagates SMTP errors for retry", async () => {
  const { args, notifications } = setup({ id: "noti_failed", status: "failure" });
  notifications.createNotifications.mockRejectedValueOnce(new Error("SMTP unavailable"));
  await expect(handler(args)).rejects.toThrow("SMTP unavailable");
  await handler(args);
  expect(notifications.createNotifications).toHaveBeenLastCalledWith(expect.objectContaining({ id: "noti_failed" }));
});

it("includes only shipped quantities and uses partial shipment wording", async () => {
  const { args, fulfillment, order, notifications } = setup();
  fulfillment.items[0].quantity = 1;
  order.items.push({ ...order.items[0], id: "orli_unshipped", title: "Unshipped product" });
  await handler(args);
  const { text } = (notifications.createNotifications.mock.calls[0] as any)[0].content;
  expect(text).toContain("Part of your order has been dispatched.");
  expect(text).toContain("× 1");
  expect(text).not.toContain("Unshipped product");
});

it("normalizes inventory kit quantities without duplicating purchased lines", async () => {
  const { args, order, fulfillment, notifications } = setup();
  order.items[0].variant.inventory_items = [{ inventory: { id: "i_1" }, required_quantity: 3 }];
  fulfillment.items = [{ line_item_id: "orli_1", quantity: 6, inventory_item_id: "i_1" }, { line_item_id: "orli_1", quantity: 2, inventory_item_id: "i_2" }];
  await handler(args);
  const { text } = (notifications.createNotifications.mock.calls[0] as any)[0].content;
  expect(text.match(/Oil <special>/g)).toHaveLength(1);
  expect(text).toContain("× 2");
});

it("works without tracking or images and falls back to the billing name", async () => {
  const { args, fulfillment, order, notifications } = setup();
  fulfillment.labels = [];
  order.shipping_address = { first_name: "", last_name: "" };
  order.items[0].thumbnail = "javascript:alert(1)";
  await handler(args);
  const { text, html } = (notifications.createNotifications.mock.calls[0] as any)[0].content;
  expect(text).toContain("Hi Billing Name,");
  expect(text).not.toContain("Tracking:");
  expect(html).not.toContain("<img");
});

it("omits unsafe tracking URLs but keeps tracking numbers", async () => {
  const { args, fulfillment, notifications } = setup();
  fulfillment.labels[0].tracking_url = "javascript:alert(1)";
  await handler(args);
  const { text, html } = (notifications.createNotifications.mock.calls[0] as any)[0].content;
  expect(html).toContain("TRACK123");
  expect(html + text).not.toContain("javascript:");
});

it.each(["unlinked", "unshipped", "cancelled", "missing email", "empty shipment"])("rejects %s data without sending", async (scenario) => {
  const { args, fulfillment, order, notifications } = setup();
  if (scenario === "unlinked") fulfillment.order.id = "";
  if (scenario === "unshipped") fulfillment.shipped_at = "";
  if (scenario === "cancelled") fulfillment.canceled_at = "2026-11-22";
  if (scenario === "missing email") order.email = "";
  if (scenario === "empty shipment") fulfillment.items = [];
  await expect(handler(args)).rejects.toThrow();
  expect(notifications.createNotifications).not.toHaveBeenCalled();
});

it("allows a separate fulfillment on the same order to notify separately", async () => {
  const first = setup();
  const second = setup();
  second.args.event.data.id = second.fulfillment.id = "ful_456";
  await handler(first.args);
  await handler(second.args);
  expect(second.notifications.createNotifications).toHaveBeenCalledWith(expect.objectContaining({ idempotency_key: "zoho-order-dispatched-ful_456" }));
});

it.each(["order-confirmation", "order-dispatched"])("sends %s through the existing Zoho transport", async (template) => {
  const sendMail = jest.fn().mockResolvedValue({ messageId: "smtp_123" });
  (nodemailer.createTransport as jest.Mock).mockReturnValue({ verify: jest.fn().mockResolvedValue(undefined), sendMail });
  const provider = new ZohoMailProvider({}, { host: "smtp.example.com", port: 465, user: "user", password: "test", from: "shop@example.com" });
  await expect(provider.send({ channel: "email", to: "buyer@example.com", template, content: { subject: "Subject", html: "<p>Body</p>", text: "Body" } } as any)).resolves.toEqual({ id: "smtp_123" });
  expect(sendMail).toHaveBeenCalledWith({ from: "shop@example.com", to: "buyer@example.com", subject: "Subject", html: "<p>Body</p>", text: "Body" });
});

it("retries an existing failed email without changing shipment state", async () => {
  const { args, notifications } = setup({ id: "noti_failed", status: "failure" });
  await retryDispatchEmail({ container: args.container, args: ["ful_123"] } as any);
  expect(notifications.createNotifications).toHaveBeenCalledWith(expect.objectContaining({ id: "noti_failed" }));
});

it.each([undefined, { id: "noti_sent", status: "success" }])("refuses a recovery send unless a failed record exists", async (record) => {
  const { args, notifications } = setup(record);
  await expect(retryDispatchEmail({ container: args.container, args: ["ful_123"] } as any)).rejects.toThrow("No failed dispatch notification");
  expect(notifications.createNotifications).not.toHaveBeenCalled();
});
