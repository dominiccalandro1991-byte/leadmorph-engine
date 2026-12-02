import test from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { verifyStripeWebhookSignature } from "./stripe-signature";

test("verifyStripeWebhookSignature accepts valid signature within tolerance and rejects tampered/expired payloads", () => {
  const secret = "whsec_test_secret_123";
  const payload = JSON.stringify({ id: "evt_123", type: "checkout.session.completed" });
  const now = 1764660000;
  const sig = createHmac("sha256", secret).update(`${now}.${payload}`, "utf8").digest("hex");
  const header = `t=${now},v1=${sig}`;

  assert.equal(verifyStripeWebhookSignature(payload, header, secret, { nowSeconds: now + 30 }), true);
  assert.equal(verifyStripeWebhookSignature(payload + " ", header, secret, { nowSeconds: now + 30 }), false);
  assert.equal(verifyStripeWebhookSignature(payload, header, secret, { nowSeconds: now + 600 }), false);
  assert.equal(verifyStripeWebhookSignature(payload, "t=123,v1=deadbeef", secret, { nowSeconds: 123 }), false);
});
