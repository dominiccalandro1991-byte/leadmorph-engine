import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Verify Stripe `stripe-signature` HMAC-SHA256 header (`t=<ts>,v1=<hex>`).
 * Rejects signatures older than `toleranceSeconds` (default 300s) to block replay attacks.
 */
export function verifyStripeWebhookSignature(
  payload: string,
  signatureHeader: string | null,
  webhookSecret: string,
  options: { nowSeconds?: number; toleranceSeconds?: number } = {},
): boolean {
  if (!signatureHeader || !webhookSecret) return false;
  const parts = signatureHeader.split(",").map((p) => p.trim());
  let timestamp = "";
  const v1Signatures: string[] = [];

  for (const part of parts) {
    const eq = part.indexOf("=");
    if (eq <= 0) continue;
    const key = part.slice(0, eq);
    const val = part.slice(eq + 1);
    if (key === "t") timestamp = val;
    else if (key === "v1" && val) v1Signatures.push(val);
  }

  const tsNum = Number.parseInt(timestamp, 10);
  if (!Number.isFinite(tsNum) || v1Signatures.length === 0) return false;

  const now = options.nowSeconds ?? Math.floor(Date.now() / 1000);
  const tolerance = options.toleranceSeconds ?? 300;
  if (Math.abs(now - tsNum) > tolerance) return false;

  const expectedHex = createHmac("sha256", webhookSecret)
    .update(`${timestamp}.${payload}`, "utf8")
    .digest("hex");
  const expectedBuf = Buffer.from(expectedHex, "utf8");

  for (const sig of v1Signatures) {
    const sigBuf = Buffer.from(sig, "utf8");
    if (sigBuf.length === expectedBuf.length && timingSafeEqual(sigBuf, expectedBuf)) {
      return true;
    }
  }
  return false;
}

export function isCheckoutPaymentPaid(paymentStatus: unknown): boolean {
  return paymentStatus === "paid";
}

export function resolveAllowedCheckoutOrigin(
  candidateOrigin: string | null | undefined,
  envVars: {
    betterAuthUrl?: string;
    appUrl?: string;
    nodeEnv?: string;
  } = {
    betterAuthUrl: process.env.BETTER_AUTH_URL,
    appUrl: process.env.APP_URL,
    nodeEnv: process.env.NODE_ENV,
  },
): string | null {
  const allowed = new Set<string>();
  for (const raw of [envVars.betterAuthUrl, envVars.appUrl]) {
    const trimmed = raw?.trim();
    if (!trimmed) continue;
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol === "http:" || parsed.protocol === "https:") {
        allowed.add(parsed.origin);
      }
    } catch {
      /* ignore malformed env url */
    }
  }

  const isProd = envVars.nodeEnv === "production";
  const checkLocalhost = (origin: string): boolean => {
    if (isProd) return false;
    try {
      const parsed = new URL(origin);
      return (
        parsed.protocol === "http:" &&
        (parsed.hostname === "localhost" ||
          parsed.hostname === "127.0.0.1" ||
          parsed.hostname === "[::1]")
      );
    } catch {
      return false;
    }
  };

  if (candidateOrigin) {
    try {
      const parsed = new URL(candidateOrigin);
      if (
        (parsed.protocol === "http:" || parsed.protocol === "https:") &&
        (allowed.has(parsed.origin) || checkLocalhost(parsed.origin))
      ) {
        return parsed.origin;
      }
    } catch {
      return null;
    }
    return null;
  }

  const firstAllowed = [...allowed][0];
  if (firstAllowed) return firstAllowed;
  return null;
}
