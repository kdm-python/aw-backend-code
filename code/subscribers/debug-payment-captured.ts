import type { SubscriberArgs, SubscriberConfig } from "@medusajs/framework";

export default async function debugPaymentCaptured({
  event,
}: SubscriberArgs<{ id: string }>) {
  console.log("🔥 PAYMENT.CAPTURED EVENT RECEIVED", JSON.stringify(event.data));
}

export const config: SubscriberConfig = {
  event: "payment.captured",
};
