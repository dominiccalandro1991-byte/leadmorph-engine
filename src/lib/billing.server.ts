import { withTransaction } from "./db";
import { CREDIT_PACKS, type CreditPackId } from "./helix-lattice";
import { verifyStripeWebhookSignature } from "./stripe-signature";
import { ensureUserWorkspace } from "./workspace.server";

export async function createCheckoutSessionForUser(params: {
  userId: string;
  email: string | null;
  packId: CreditPackId;
  origin: string;
}): Promise<{ ok: true; url: string } | { ok: false; error: string }> {
  const stripeKey = process.env.STRIPE_SECRET_KEY?.trim();
  if (!stripeKey) {
    return {
      ok: false,
      error: "Stripe Checkout requires STRIPE_SECRET_KEY on the server.",
    };
  }

  const pack = CREDIT_PACKS[params.packId];
  if (!pack) {
    return { ok: false, error: "Invalid credit pack selected." };
  }

  let parsedOrigin: URL;
  try {
    parsedOrigin = new URL(params.origin);
    if (parsedOrigin.protocol !== "http:" && parsedOrigin.protocol !== "https:") {
      return { ok: false, error: "Invalid checkout origin" };
    }
  } catch {
    return { ok: false, error: "Invalid checkout origin" };
  }

  const successUrl = `${parsedOrigin.origin}/?checkout=success&pack=${pack.id}`;
  const cancelUrl = `${parsedOrigin.origin}/?checkout=cancelled`;

  const form = new URLSearchParams();
  form.set("mode", "payment");
  form.set("success_url", successUrl);
  form.set("cancel_url", cancelUrl);
  form.set("client_reference_id", params.userId);
  if (params.email) {
    form.set("customer_email", params.email);
  }
  form.set("line_items[0][quantity]", "1");
  form.set("line_items[0][price_data][currency]", "usd");
  form.set("line_items[0][price_data][unit_amount]", String(pack.priceCents));
  form.set("line_items[0][price_data][product_data][name]", `LeadMorph ${pack.name} — ${pack.credits.toLocaleString()} Credits`);
  form.set(
    "line_items[0][price_data][product_data][description]",
    "Non-shrinking B2B outbound & Helix Lattice enrichment credits. Zero charge for locally filtered duplicates.",
  );
  form.set("metadata[user_id]", params.userId);
  form.set("metadata[pack_id]", pack.id);
  form.set("metadata[credits]", String(pack.credits));

  try {
    const res = await fetch("https://api.stripe.com/v1/checkout/sessions", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${stripeKey}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: form.toString(),
      signal: AbortSignal.timeout(15_000),
    });

    const data = (await res.json()) as { url?: string; error?: { message?: string } };
    if (!res.ok || !data.url) {
      return {
        ok: false,
        error: data.error?.message || `Stripe Checkout failed (${res.status})`,
      };
    }
    return { ok: true, url: data.url };
  } catch {
    return { ok: false, error: "Network error reaching Stripe Checkout API." };
  }
}

export async function processStripeWebhookEvent(params: {
  rawBody: string;
  signatureHeader: string | null;
}): Promise<{ status: number; body: Record<string, unknown> }> {
  const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET?.trim();
  if (!webhookSecret) {
    return {
      status: 503,
      body: { error: "STRIPE_WEBHOOK_SECRET is not configured" },
    };
  }

  const valid = verifyStripeWebhookSignature(
    params.rawBody,
    params.signatureHeader,
    webhookSecret,
  );
  if (!valid) {
    return { status: 400, body: { error: "Invalid Stripe signature" } };
  }

  let event: {
    id?: string;
    type?: string;
    data?: {
      object?: {
        id?: string;
        payment_status?: string;
        client_reference_id?: string | null;
        metadata?: Record<string, string | undefined>;
      };
    };
  };
  try {
    event = JSON.parse(params.rawBody);
  } catch {
    return { status: 400, body: { error: "Invalid JSON payload" } };
  }

  const eventId = typeof event.id === "string" ? event.id.trim() : "";
  const eventType = typeof event.type === "string" ? event.type.trim() : "";
  if (!eventId || !eventType) {
    return { status: 400, body: { error: "Missing Stripe event id or type" } };
  }

  if (eventType !== "checkout.session.completed") {
    return { status: 200, body: { received: true, ignored: eventType } };
  }

  const sessionObj = event.data?.object;
  if (!sessionObj || (sessionObj.payment_status && sessionObj.payment_status !== "paid")) {
    return { status: 200, body: { received: true, skipped: "unpaid" } };
  }

  const userId =
    sessionObj.metadata?.user_id?.trim() || sessionObj.client_reference_id?.trim() || "";
  const packId = sessionObj.metadata?.pack_id?.trim() as CreditPackId | undefined;
  const pack = packId ? CREDIT_PACKS[packId] : undefined;

  if (!userId || !pack) {
    return {
      status: 400,
      body: { error: "Webhook metadata missing valid user_id or allowlisted pack_id" },
    };
  }

  await ensureUserWorkspace(userId);

  const outcome = await withTransaction(async (tx) => {
    // Idempotent deduplication on stripe_event_id
    const inserted = await tx<{ stripe_event_id: string }>`
      insert into stripe_events (stripe_event_id, event_type, user_id, pack_id, credits_added)
      values (${eventId}, ${eventType}, ${userId}, ${pack.id}, ${pack.credits})
      on conflict (stripe_event_id) do nothing
      returning stripe_event_id
    `;

    if (inserted.length === 0) {
      return { duplicate: true, creditsAdded: 0 };
    }

    const bal = await tx<{ credits: number }>`
      update credit_balances
      set credits = credits + ${pack.credits},
          lifetime_granted = lifetime_granted + ${pack.credits},
          updated_at = now()
      where user_id = ${userId}
      returning credits
    `;

    const newBalance = bal[0]?.credits ?? pack.credits;
    const ledgerId = `stripe_${eventId}`;
    const note = `${pack.name} pack (+${pack.credits.toLocaleString()} non-shrinking credits)`;

    await tx`
      insert into credit_ledger (id, user_id, kind, delta, balance_after, note, stripe_event_id)
      values (${ledgerId}, ${userId}, 'purchase', ${pack.credits}, ${newBalance}, ${note}, ${eventId})
      on conflict (id) do nothing
    `;

    return { duplicate: false, creditsAdded: pack.credits, balanceAfter: newBalance };
  });

  return { status: 200, body: { received: true, ...outcome } };
}
