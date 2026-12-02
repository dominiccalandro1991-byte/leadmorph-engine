import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "./auth/middleware";
import { buildCanonicalKey } from "./dedup-gate";
import { CREDIT, creditCost, type Channel } from "./helix-lattice";
import type { MorphCopy, MorphLeadInput, MorphLeadResult, MorphResponse } from "./morph-types";
import { compileMorphPrompt } from "./prompt-compiler";

const morphLeadInputSchema = z.object({
  id: z.string().min(1),
  fullName: z.string().min(1),
  title: z.string(),
  company: z.string(),
  email: z.string(),
  phone: z.string(),
  linkedin: z.string(),
  domain: z.string().default(""),
  industry: z.string(),
  location: z.string(),
  notes: z.string(),
  xUrl: z.string().default(""),
  votes: z.number().default(0),
  topic: z.string().default(""),
  persona: z.string(),
  morphScore: z.number().min(0).max(100),
  painSeed: z.string(),
  hookSeed: z.string(),
});

const morphRequestSchema = z.object({
  batchId: z.string().optional(),
  minMorphScore: z.number().min(0).max(100).optional(),
  sender: z.object({
    name: z.string().min(1),
    title: z.string(),
    company: z.string(),
    product: z.string().min(1),
    valueProp: z.string().min(1),
    tone: z.enum(["direct", "consultative", "bold"]),
  }),
  channels: z
    .array(z.enum(["email", "linkedin", "call", "sms"]))
    .min(1)
    .max(CREDIT.maxChannels),
  leads: z.array(morphLeadInputSchema).min(1).max(CREDIT.maxLeads),
});

export const getAiStatus = createServerFn({ method: "GET" }).handler(async () => {
  return { available: Boolean(process.env.XAI_API_KEY?.trim()) };
});

export const morphLeads = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input: unknown) => morphRequestSchema.parse(input))
  .handler(async ({ data, context }): Promise<MorphResponse> => {
    const apiKey = process.env.XAI_API_KEY?.trim();
    if (!apiKey) {
      return {
        ok: false,
        error: "XAI_API_KEY is not configured on the server — set it in Secrets to generate live Grok copy.",
      };
    }

    // Server-side local deduplication & fit gate so duplicates never burn XAI credits.
    const minScore = data.minMorphScore ?? 0;
    const seenKeys = new Set<string>();
    const eligibleLeads: MorphLeadInput[] = [];
    for (const lead of data.leads) {
      const key = buildCanonicalKey({
        email: lead.email,
        fullName: lead.fullName,
        domain: lead.domain,
        company: lead.company,
        linkedin: lead.linkedin,
        xUrl: lead.xUrl,
      });
      if (seenKeys.has(key) || lead.morphScore < minScore) {
        continue;
      }
      seenKeys.add(key);
      eligibleLeads.push(lead);
    }

    const skippedServerSide = data.leads.length - eligibleLeads.length;
    const creditsSavedServerSide = creditCost(skippedServerSide, data.channels.length);

    if (eligibleLeads.length === 0) {
      return {
        ok: false,
        error: "All selected leads were filtered locally as duplicates or below the fit gate. 0 XAI credits charged.",
      };
    }

    const cost = creditCost(eligibleLeads.length, data.channels.length);
    const {
      reserveCreditsAtomically,
      refundReservedCredits,
      finalizeMorphBatch,
    } = await import("./workspace.server");

    const reservation = await reserveCreditsAtomically(context.userId, cost);
    if (!reservation.ok) {
      return { ok: false, error: reservation.error };
    }

    const prompt = compileMorphPrompt({
      sender: data.sender,
      channels: data.channels as Channel[],
      leads: eligibleLeads,
    });
    const body = {
      model: "grok-4.5",
      temperature: 0.5,
      max_tokens: 1800,
      response_format: { type: "json_object" as const },
      messages: [
        {
          role: "system",
          content:
            "You write sendable B2B outreach. Return only valid JSON matching the schema. No markdown.",
        },
        { role: "user", content: prompt },
      ],
    };

    let result = await callXai(apiKey, body);
    if (!result.ok) {
      result = await callXai(apiKey, body);
    }

    if (!result.ok) {
      await refundReservedCredits(context.userId, cost);
      return result;
    }

    await finalizeMorphBatch(context.userId, {
      batchId: data.batchId,
      cost,
      remainingCredits: reservation.remainingCredits,
      channels: data.channels as Channel[],
      results: result.leads,
      creditsSavedServerSide,
    });

    return {
      ok: true,
      leads: result.leads,
      chargedCredits: cost,
      remainingCredits: reservation.remainingCredits,
      skippedServerSide,
      creditsSavedServerSide,
    };
  });

async function callXai(
  apiKey: string,
  body: Record<string, unknown>,
): Promise<{ ok: true; leads: MorphLeadResult[] } | { ok: false; error: string }> {
  try {
    const res = await fetch("https://api.x.ai/v1/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(25_000),
    });
    if (!res.ok) {
      return { ok: false, error: `xAI API error ${res.status}` };
    }
    const json = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const text = json.choices?.[0]?.message?.content ?? "";
    const parsed = parseMorphJson(text);
    if (!parsed) return { ok: false, error: "Could not parse generated copy" };
    return { ok: true, leads: parsed };
  } catch {
    return { ok: false, error: "Network error talking to xAI" };
  }
}

function parseMorphJson(text: string): MorphLeadResult[] | null {
  const stripped = text
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/, "");
  try {
    const data = JSON.parse(stripped) as { leads?: unknown };
    if (!Array.isArray(data.leads)) return null;
    const out: MorphLeadResult[] = [];
    for (const item of data.leads) {
      if (!item || typeof item !== "object") continue;
      const rec = item as Record<string, unknown>;
      const id = typeof rec.id === "string" ? rec.id : "";
      if (!id) continue;
      const enr = (rec.enrichment ?? {}) as Record<string, unknown>;
      const ch = (rec.channels ?? {}) as Record<string, unknown>;
      out.push({
        id,
        enrichment: {
          persona: str(enr.persona),
          pain: str(enr.pain),
          hook: str(enr.hook),
          proofAngle: str(enr.proofAngle),
          companySnapshot: str(enr.companySnapshot),
        },
        channels: normalizeChannels(ch),
      });
    }
    return out.length ? out : null;
  } catch {
    return null;
  }
}

function str(v: unknown): string {
  return typeof v === "string" ? v.trim() : "";
}

function normalizeChannels(ch: Record<string, unknown>): MorphCopy {
  const copy: MorphCopy = {};
  if (ch.email && typeof ch.email === "object") {
    const e = ch.email as Record<string, unknown>;
    copy.email = { subject: str(e.subject), body: str(e.body), ps: str(e.ps) };
  }
  if (ch.linkedin && typeof ch.linkedin === "object") {
    const l = ch.linkedin as Record<string, unknown>;
    copy.linkedin = { connectionNote: str(l.connectionNote), followUp: str(l.followUp) };
  }
  if (ch.call && typeof ch.call === "object") {
    const c = ch.call as Record<string, unknown>;
    const discovery = Array.isArray(c.discovery)
      ? c.discovery.map((d) => str(d)).filter(Boolean)
      : [];
    copy.call = { opener: str(c.opener), discovery, close: str(c.close) };
  }
  if (ch.sms && typeof ch.sms === "object") {
    const s = ch.sms as Record<string, unknown>;
    copy.sms = { text: str(s.text) };
  }
  return copy;
}
