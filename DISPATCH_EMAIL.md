# Dispatch email

The `zoho-order-dispatched` subscriber handles Medusa 2.17.0's
`shipment.created` event. Its `id` is a fulfillment ID, not an order ID.
Creating a fulfillment alone does not send this email. Marking it shipped
does, unless the Admin's **Send notifications** toggle is disabled.

The email uses the order's email, shipping full name (billing name or
`Customer` as fallback), reference, purchased item titles/options, and the
quantities in this fulfillment. Images and tracking links are optional;
only absolute HTTP(S) URLs are rendered. Multiple tracking labels are
supported. Partial shipments describe only the items shipped.

## Deployment and manual test

1. Deploy the committed overlay using the existing `aw-backend-deploy`
   procedure. Both the server and worker must load the new build. No new
   environment variables or database migrations are required. The existing
   SMTP settings and shared Redis locking provider are required; the current
   production deployment already configures that provider.
2. Use a controlled order with an inbox you can inspect. In Medusa Admin,
   create a fulfillment for the desired items if it does not already exist.
   Creating it should not send a dispatch email.
3. In that fulfillment, select **Mark as shipped**, optionally add tracking,
   leave **Send notifications** enabled, and save. Confirm the email and its
   product quantities. An existing order works, provided its fulfillment has
   not already been shipped. Installing the subscriber does not send emails
   for historical shipments.
4. Inspect the worker journal:
   `journalctl -u medusajs-worker -f`. Look for `[Zoho Mail] Dispatch email
   accepted` with the order and fulfillment IDs. SMTP acceptance does not
   establish inbox delivery; check the inbox/spam folder too.
5. On a separate controlled shipment, disable **Send notifications** and
   verify the suppression log and absence of an email.

The subscriber does not change fulfillment state or call Royal Mail.
The Royal Mail export and order confirmation subscribers are unchanged.
This manual Medusa action is separate from the future Click & Drop trigger,
which must be the owner's manual **Despatched** action, never label generation.

## Duplicate protection and failure recovery

Processing is serialized through Medusa's locking module per fulfillment.
The persistent notification key is `zoho-order-dispatched-<fulfillment ID>`.
Existing successful or pending records are skipped, including event replays.
Separate fulfillments for the same order have separate keys. A failed send
throws and retains its notification record; a retry reuses that record's ID,
as required by Medusa 2.17.0.

The event bus defaults to one attempt, so automatic retries are not assumed.
To retry a recorded failed notification from the source backend directory:

```sh
pnpm exec medusa exec ./src/scripts/retry-dispatch-email.ts ful_REPLACE_ME
```

When running from the deployed `.medusa/server` working directory, use the
compiled script instead:

```sh
./node_modules/.bin/medusa exec ./src/scripts/retry-dispatch-email.js ful_REPLACE_ME
```

Use the fulfillment ID from the failure log or Admin, not the order ID.
The command refuses missing, pending, or successful records and never creates
a new shipment. A second concurrent retry is protected by the same lock.
Resolve the SMTP cause before retrying. If SMTP accepted a message but the
connection or worker failed before success was recorded, verify delivery
before retrying: SMTP cannot guarantee exactly-once delivery in that case.

## Local verification

The matching source and tests are also copied into the local monorepo
backend. From `medusajs-andyswatches/apps/backend`, run:

```sh
TEST_TYPE=unit NODE_OPTIONS=--experimental-vm-modules ./node_modules/.bin/jest --runInBand --runTestsByPath src/modules/zoho-email/__tests__/order-dispatched.unit.spec.ts --setupFiles
./node_modules/.bin/tsc --noEmit --pretty false
```

The empty `--setupFiles` override bypasses the repository's missing
`integration-tests/setup.js`; this suite uses mocked transport and services,
and needs no database, Redis, or SMTP connection. Tests cover event lookup,
content escaping, partial quantities, inventory kits, tracking, suppression,
sequential/concurrent duplicates, failed-send recovery, and Zoho template
compatibility. Real Admin-to-worker-to-inbox delivery is the deployment test.
