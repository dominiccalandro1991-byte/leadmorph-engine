import { createFileRoute } from "@tanstack/react-router";
import { processStripeWebhookEvent } from "@/lib/billing.server";

export const Route = createFileRoute("/api/stripe/webhook")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const rawBody = await request.text();
        const signatureHeader = request.headers.get("stripe-signature");
        const result = await processStripeWebhookEvent({ rawBody, signatureHeader });
        return Response.json(result.body, { status: result.status });
      },
    },
  },
});
