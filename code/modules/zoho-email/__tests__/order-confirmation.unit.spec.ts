import handler, { config } from "../../../subscribers/zoho-order-confirmation";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";

describe("Zoho order placed emails", () => {
  function setup(existingNotifications: object[] = []) {
    const order = {
      id: "order_123",
      display_id: 1001,
      email: "customer@example.com",
      currency_code: "gbp",
      total: 125,
      shipping_address: {
        first_name: "Andy & Co",
        last_name: "Smith",
        phone: "01234567890",
        address_1: "1 Watch Lane",
        city: "London",
        postal_code: "SW1A 1AA",
        country_code: "gb",
      },
      items: [{ title: "Watch <special>", quantity: 1, total: 125 }],
    };
    const query = {
      graph: jest.fn().mockResolvedValue({ data: [order] }),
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
      event: { data: { id: "order_123" } },
      container: { resolve: (key: string) => services[key] },
    } as unknown as Parameters<typeof handler>[0];
    return { args, query, notifications };
  }

  it("sends the customer confirmation and both staff emails with order details", async () => {
    const { args, query, notifications } = setup();
    expect(config.event).toBe("order.placed");
    await handler(args);
    expect(query.graph).toHaveBeenCalledTimes(1);
    expect(query.graph).toHaveBeenCalledWith(
      expect.objectContaining({ entity: "order", filters: { id: "order_123" } }),
    );
    expect(notifications.createNotifications).toHaveBeenCalledTimes(3);
    for (const to of ["kyle.marden@yahoo.co.uk", "andy@andyswatches.com"]) {
      expect(notifications.createNotifications).toHaveBeenCalledWith(
        expect.objectContaining({
          to,
          template: "order-placed-staff",
          idempotency_key: `zoho-order-placed-staff-order_123-${to}`,
          content: {
            subject: "Andy's Watches - New order #1001",
            html: expect.stringContaining("Andy &amp; Co Smith"),
            text: expect.stringContaining("customer@example.com"),
          },
        }),
      );
    }
    const staffContent = notifications.createNotifications.mock.calls[1][0].content;
    expect(staffContent.html).toContain("Watch &lt;special&gt;");
    expect(staffContent.text).toContain("Watch <special> × 1: £125.00");
    expect(staffContent.text).toContain("01234567890");
    expect(staffContent.text).toContain("1 Watch Lane, London, SW1A 1AA, GB");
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

  it("sends missing staff notifications when the customer confirmation already succeeded", async () => {
    const { args, notifications } = setup();
    notifications.listNotifications
      .mockResolvedValueOnce([{ id: "customer_noti", status: "success" }]);
    await handler(args);
    expect(notifications.createNotifications).toHaveBeenCalledTimes(2);
    expect(notifications.createNotifications.mock.calls.map(([notification]) => notification.to))
      .toEqual(["kyle.marden@yahoo.co.uk", "andy@andyswatches.com"]);
  });

  it("retries only the failed staff email after a partial success", async () => {
    const { args, notifications } = setup();
    notifications.listNotifications
      .mockResolvedValueOnce([{ id: "customer_noti", status: "success" }])
      .mockResolvedValueOnce([{ id: "kyle_noti", status: "success" }])
      .mockResolvedValueOnce([{ id: "andy_noti", status: "failure" }]);
    await handler(args);
    expect(notifications.createNotifications).toHaveBeenCalledTimes(1);
    expect(notifications.createNotifications).toHaveBeenCalledWith(
      expect.objectContaining({ id: "andy_noti", to: "andy@andyswatches.com" }),
    );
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

  it("fails clearly when the order does not exist", async () => {
    const { args, query, notifications } = setup();
    query.graph.mockReset().mockResolvedValue({ data: [] });
    await expect(handler(args)).rejects.toThrow(
      "Order order_123 not found",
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
