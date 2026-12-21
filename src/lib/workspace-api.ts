import { createServerFn } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";
import { z } from "zod";
import { authMiddleware } from "./auth/middleware";
import { getSessionUser } from "./auth/verify.server";
import type { CreditPackId, IngestPreset, LatticeRow } from "./helix-lattice";

const boundedRawRecordSchema = z
  .record(z.string().max(100), z.string().max(1000))
  .refine((rec) => Object.keys(rec).length <= 50, "Too many raw CSV/JSON fields")
  .default({});

const packIdSchema = z
  .object({
    packId: z.enum(["starter", "growth", "scale"]),
  })
  .strict();

const signalVectorSchema = z
  .object({
    seniority: z.number().min(0).max(1),
    completeness: z.number().min(0).max(1),
    reachability: z.number().min(0).max(1),
    companyGravity: z.number().min(0).max(1),
    channelFitness: z
      .object({
        email: z.number().min(0).max(1),
        linkedin: z.number().min(0).max(1),
        call: z.number().min(0).max(1),
        sms: z.number().min(0).max(1),
      })
      .strict(),
    morphScore: z.number().min(0).max(100),
    persona: z.enum([
      "Budget Holder",
      "Champion",
      "Operator",
      "Technical Evaluator",
      "Peer",
      "Unknown",
    ]),
    inferredPain: z.string().max(500),
    companyTier: z.enum(["seed", "growth", "enterprise", "unknown"]),
    hookSeed: z.string().max(500),
  })
  .strict();

const leadAtomSchema = z
  .object({
    id: z.string().min(1).max(120),
    raw: boundedRawRecordSchema,
    firstName: z.string().max(120),
    lastName: z.string().max(120),
    fullName: z.string().max(240),
    title: z.string().max(200),
    company: z.string().max(200),
    email: z.string().max(254),
    phone: z.string().max(64),
    linkedin: z.string().max(500),
    domain: z.string().max(253),
    industry: z.string().max(120),
    notes: z.string().max(2000),
    location: z.string().max(200),
    xUrl: z.string().max(500),
    votes: z.number().int().min(0).max(10_000_000),
    topic: z.string().max(120),
  })
  .strict();

const latticeRowSchema = z
  .object({
    atom: leadAtomSchema,
    signals: signalVectorSchema,
  })
  .strict();

const saveBatchSchema = z
  .object({
    batchId: z.string().min(1).max(120),
    sourceName: z.string().min(1).max(200),
    preset: z.enum(["standard", "product_hunt"]),
    minMorphScore: z.number().int().min(0).max(100),
    creditsSavedEst: z.number().int().min(0).max(100000),
    kept: z.array(latticeRowSchema).max(500),
    filtered: z
      .array(
        z
          .object({
            row: latticeRowSchema,
            kind: z.enum(["duplicate", "low_fit"]),
            reason: z.string().max(500),
          })
          .strict(),
      )
      .max(500),
  })
  .strict();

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
    const { createCheckoutSessionForUser, resolveAllowedCheckoutOrigin } = await import(
      "./billing.server"
    );
    const req = getRequest();
    const sessionUser = await getSessionUser(context.bearerToken).catch(() => null);
    const candidateOrigin = req?.headers.get("origin");
    const safeOrigin = resolveAllowedCheckoutOrigin(candidateOrigin);
    if (!safeOrigin) {
      return {
        ok: false as const,
        error: "Checkout origin is not allowlisted. Configure BETTER_AUTH_URL or APP_URL.",
      };
    }
    return createCheckoutSessionForUser({
      userId: context.userId,
      email: sessionUser?.email ?? null,
      packId: data.packId as CreditPackId,
      origin: safeOrigin,
    });
  });

export const requestDemoTopUp = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    const { grantPreviewDemoCredits } = await import("./workspace.server");
    return grantPreviewDemoCredits(context.userId);
  });
