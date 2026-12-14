import { AbstractNotificationProviderService } from "@medusajs/framework/utils";

import type {
  ProviderSendNotificationDTO,
  ProviderSendNotificationResultsDTO,
} from "@medusajs/framework/types";

import nodemailer, { type Transporter } from "nodemailer";

type ZohoMailOptions = {
  host: string;
  port: number;
  user: string;
  password: string;
  from: string;
};

class ZohoMailProviderService extends AbstractNotificationProviderService {
  static identifier = "zoho-mail";

  private transporter: Transporter;
  private from: string;

  constructor(container: Record<string, unknown>, options: ZohoMailOptions) {
    super();

    this.from = options.from;

    this.transporter = nodemailer.createTransport({
      host: options.host,
      port: Number(options.port),
      secure: Number(options.port) === 465,
      requireTLS: Number(options.port) === 587,
      connectionTimeout: 10000,
      greetingTimeout: 10000,
      socketTimeout: 30000,
      auth: {
        user: options.user,
        pass: options.password,
      },
    });

    this.transporter
      .verify()
      .then(() => {
        console.log("[Zoho] SMTP connection verified");
      })
      .catch((error) => {
        console.error("[Zoho] SMTP connection failed:", error);
      });
  }

  static validateOptions(options: Record<string, any>): void {
    const required = ["host", "port", "user", "password", "from"];

    for (const key of required) {
      if (!options[key]) {
        throw new Error(`Zoho Mail: Missing required option ${key}`);
      }
    }

    const port = Number(options.port);
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      throw new Error(
        "Zoho Mail: SMTP port must be an integer between 1 and 65535",
      );
    }
  }

  async send(
    notification: ProviderSendNotificationDTO,
  ): Promise<ProviderSendNotificationResultsDTO> {
    if (notification.channel !== "email") {
      throw new Error("Zoho Mail only supports email");
    }

    let subject: string;
    let html: string;
    let text: string | undefined;

    if (notification.template === "test-email") {
      subject = "Andy's Watches - Email Test";
      html = "<h2>Andy's Watches</h2><p>Email is working!</p>";
      text = "Email is working!";
    } else if (
      ["order-confirmation", "order-dispatched", "order-placed-staff"].includes(notification.template) &&
      notification.content?.subject &&
      notification.content?.html
    ) {
      subject = notification.content.subject;
      html = notification.content.html;
      text = notification.content.text ?? undefined;
    } else {
      throw new Error(
        `Zoho Mail: Unsupported template ${notification.template}`,
      );
    }

    console.log("[Zoho] Sending email to:", notification.to);

    const result = await this.transporter.sendMail({
      from: this.from,
      to: notification.to,
      subject,
      html,
      text,
    });

    console.log("[Zoho] Email accepted:", result.messageId);

    return {
      id: result.messageId,
    };
  }
}

export default ZohoMailProviderService;
