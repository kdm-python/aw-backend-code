import { loadEnv, defineConfig } from "@medusajs/framework/utils";

loadEnv(process.env.NODE_ENV || "development", process.cwd());

module.exports = defineConfig({
  projectConfig: {
    databaseUrl: process.env.DATABASE_URL,
    redisUrl: process.env.REDIS_URL,
    http: {
      storeCors: process.env.STORE_CORS!,
      adminCors: process.env.ADMIN_CORS!,
      authCors: process.env.AUTH_CORS!,
      jwtSecret: process.env.JWT_SECRET,
      cookieSecret: process.env.COOKIE_SECRET,
      ...(process.env.AW_AUTH_ENABLED === "true" ? {
        authMethodsPerActor: { user: ["emailpass"], customer: ["emailpass", "aw-authentik"] },
      } : {}),
    },
  },
  modules: [
    ...(process.env.AW_AUTH_ENABLED === "true" ? [{
      resolve: "@medusajs/medusa/auth",
      options: { providers: [
        { resolve: "@medusajs/medusa/auth-emailpass", id: "emailpass" },
        { resolve: "./src/modules/aw-customer-auth", id: "aw-authentik", options: {
          serviceUrl: process.env.AW_AUTH_SERVICE_URL,
          connectorSecret: process.env.AW_AUTH_CONNECTOR_SECRET,
        } },
      ] },
    }] : []),
    // FILE MODULE
    {
      resolve: "@medusajs/medusa/file",
      options: {
        providers: [
          {
            resolve: "@medusajs/medusa/file-local",
            id: "local",
            options: {
              upload_dir: "static",
              backend_url: `${process.env.MEDUSA_BACKEND_URL}/static`,
            },
          },
        ],
      },
    },

    // PAYMENT MODULE
    {
      resolve: "@medusajs/medusa/payment",
      options: {
        providers: [
          {
            resolve: "@medusajs/medusa/payment-stripe",
            id: "stripe",
            options: {
              apiKey: process.env.STRIPE_API_KEY,
              webhookSecret: process.env.STRIPE_WEBHOOK_SECRET,
              capture: true,
            },
          },
        ],
      },
    },
    // EMAIL MODULE

    {
      resolve: "@medusajs/medusa/notification",
      options: {
        providers: [
          {
            resolve: "@medusajs/medusa/notification-local",
            id: "local",
            options: {
              channels: ["feed"],
            },
          },
          {
            resolve: "./src/modules/zoho-email",
            id: "zoho-mail",
            options: {
              channels: ["email"],
              host: process.env.SMTP_HOST,
              port: Number(process.env.SMTP_PORT || 465),
              user: process.env.SMTP_USER,
              password: process.env.SMTP_PASSWORD,
              from: process.env.SMTP_FROM,
            },
          },
        ],
      },
    },
  ],
});
