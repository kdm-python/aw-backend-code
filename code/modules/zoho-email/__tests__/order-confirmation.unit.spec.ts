import handler, { config } from "../../../subscribers/zoho-order-confirmation";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";

describe("Zoho payment capture confirmation", () => {
  function setup(existingNotifications: object[] = []) {
    const order = {
      id: "order_123",
      display_id: 1001,
      email: "customer@example.com",
      currency_code: "gbp",
      total: 125,
      shipping_address: { first_name: "Andy & Co" },
      items: [{ title: "Watch <special>", quantity: 1, total: 125 }],
    };
    const query = {
      graph: jest
        .fn()
        .mockResolvedValueOnce({
          data: [
            {
              id: "pay_123",
              payment_collection: { order: { id: order.id } },
            },
          ],
        })
        .mockResolvedValueOnce({ data: [order] }),
    };
    const notifications = {
      listNotifications: jest.fn().mockResolvedValue(existingNotifications),
      createNotifications: jest.fn().mockResolvedValue({}),
    };
    const services = {
      [ContainerRegistrationKeys.QUERY]: query,
      [ContainerRegistrationKeys.LOGGER]: { info: jest.fn() },
      [Modules.NOTIFICATION]: notifications,
    };
    const args = {
      event: { data: { id: "pay_123" } },
      container: { resolve: (key: string) => services[key] },
    } as unknown as Parameters<typeof handler>[0];
    return { args, query, notifications };
  }

  it("resolves the captured payment to its order and sends escaped HTML", async () => {
    const { args, query, notifications } = setup();
    expect(config.event).toBe("payment.captured");
    await handler(args);
    expect(query.graph).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        entity: "payment",
        filters: { id: "pay_123" },
      }),
    );
    expect(query.graph).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        entity: "order",
        filters: { id: "order_123" },
      }),
    );
    expect(notifications.createNotifications).toHaveBeenCalledWith(
      expect.objectContaining({
        to: "customer@example.com",
        channel: "email",
        template: "order-confirmation",
        resource_id: "order_123",
        idempotency_key: "zoho-order-confirmation-order_123",
        content: expect.objectContaining({
          html: expect.stringContaining("Watch &lt;special&gt;"),
          text: expect.stringContaining("£125.00"),
        }),
      }),
    );
  });

  it("does not resend a successful notification", async () => {
    const { args, notifications } = setup([
      { id: "noti_123", status: "success" },
    ]);
    await handler(args);
    expect(notifications.createNotifications).not.toHaveBeenCalled();
  });

  it("reuses the existing notification ID when retrying a failure", async () => {
    const { args, notifications } = setup([
      { id: "noti_123", status: "failure" },
    ]);
    await handler(args);
    expect(notifications.createNotifications).toHaveBeenCalledWith(
      expect.objectContaining({ id: "noti_123" }),
    );
  });

  it("fails clearly when the payment has no linked order", async () => {
    const { args, query, notifications } = setup();
    query.graph.mockReset().mockResolvedValue({ data: [] });
    await expect(handler(args)).rejects.toThrow(
      "No order found for captured payment pay_123",
    );
    expect(notifications.createNotifications).not.toHaveBeenCalled();
  });

  it("propagates SMTP failures so the subscriber is marked failed", async () => {
    const { args, notifications } = setup();
    notifications.createNotifications.mockRejectedValue(
      new Error("SMTP unavailable"),
    );
    await expect(handler(args)).rejects.toThrow("SMTP unavailable");
  });
});
