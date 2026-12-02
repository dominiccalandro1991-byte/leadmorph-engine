import { createServerFn } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";
import { z } from "zod";
import { authMiddleware } from "./auth/middleware";
import { getSessionUser } from "./auth/verify.server";
import type { CreditPackId, IngestPreset, LatticeRow } from "./helix-lattice";

const packIdSchema = z.object({
  packId: z.enum(["starter", "growth", "scale"]),
});

const signalVectorSchema = z.object({
  seniority: z.number(),
  completeness: z.number(),
  reachability: z.number(),
  companyGravity: z.number(),
  channelFitness: z.object({
    email: z.number(),
    linkedin: z.number(),
    call: z.number(),
    sms: z.number(),
  }),
  morphScore: z.number(),
  persona: z.enum([
    "Budget Holder",
    "Champion",
    "Operator",
    "Technical Evaluator",
    "Peer",
    "Unknown",
  ]),
  inferredPain: z.string(),
  companyTier: z.enum(["seed", "growth", "enterprise", "unknown"]),
  hookSeed: z.string(),
});

const leadAtomSchema = z.object({
  id: z.string().min(1),
  raw: z.record(z.string(), z.string()).default({}),
  firstName: z.string(),
  lastName: z.string(),
  fullName: z.string(),
  title: z.string(),
  company: z.string(),
  email: z.string(),
  phone: z.string(),
  linkedin: z.string(),
  domain: z.string(),
  industry: z.string(),
  notes: z.string(),
  location: z.string(),
  xUrl: z.string(),
  votes: z.number(),
  topic: z.string(),
});

const latticeRowSchema = z.object({
  atom: leadAtomSchema,
  signals: signalVectorSchema,
});

const saveBatchSchema = z.object({
  batchId: z.string().min(1).max(120),
  sourceName: z.string().min(1).max(200),
  preset: z.enum(["standard", "product_hunt"]),
  minMorphScore: z.number().int().min(0).max(100),
  creditsSavedEst: z.number().int().min(0).max(100000),
  kept: z.array(latticeRowSchema).max(500),
  filtered: z
    .array(
      z.object({
        row: latticeRowSchema,
        kind: z.enum(["duplicate", "low_fit"]),
        reason: z.string(),
      }),
    )
    .max(500),
});

export const getWorkspaceState = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    const { fetchWorkspaceSnapshot } = await import("./workspace.server");
    const sessionUser = await getSessionUser(context.bearerToken).catch(() => null);
    return fetchWorkspaceSnapshot(
      context.userId,
      sessionUser?.email ?? null,
      null,
    );
  });

export const saveIngestedBatch = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input: unknown) => saveBatchSchema.parse(input))
  .handler(async ({ data, context }) => {
    const { persistIngestBatch } = await import("./workspace.server");
    return persistIngestBatch(context.userId, {
      batchId: data.batchId,
      sourceName: data.sourceName,
      preset: data.preset as IngestPreset,
      minMorphScore: data.minMorphScore,
      creditsSavedEst: data.creditsSavedEst,
      kept: data.kept as LatticeRow[],
      filtered: data.filtered as Array<{
        row: LatticeRow;
        kind: "duplicate" | "low_fit";
        reason: string;
      }>,
    });
  });

export const createCreditPackCheckout = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input: unknown) => packIdSchema.parse(input))
  .handler(async ({ data, context }) => {
    const { createCheckoutSessionForUser } = await import("./billing.server");
    const req = getRequest();
    const sessionUser = await getSessionUser(context.bearerToken).catch(() => null);
    const host =
      req?.headers.get("x-forwarded-host") ?? req?.headers.get("host") ?? "localhost:3000";
    const proto =
      req?.headers.get("x-forwarded-proto") ??
      (host.startsWith("localhost") || host.startsWith("127.0.0.1") ? "http" : "https");
    return createCheckoutSessionForUser({
      userId: context.userId,
      email: sessionUser?.email ?? null,
      packId: data.packId as CreditPackId,
      origin: `${proto}://${host}`,
    });
  });

export const requestDemoTopUp = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    const { grantPreviewDemoCredits } = await import("./workspace.server");
    return grantPreviewDemoCredits(context.userId);
  });
