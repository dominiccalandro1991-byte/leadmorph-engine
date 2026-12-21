import { dbSource, getSql, withTransaction } from "./db";
import { buildCanonicalKey } from "./dedup-gate";
import {
  CREDIT,
  creditCost,
  type Channel,
  type IngestPreset,
  type LatticeRow,
  type SignalVector,
} from "./helix-lattice";
import type { Enrichment, MorphCopy, MorphLeadResult } from "./morph-types";

export type PersistedLedgerEntry = {
  id: string;
  at: number;
  kind: "grant" | "purchase" | "morph" | "refund";
  delta: number;
  balanceAfter: number;
  note: string;
};

export type PersistedLeadRow = LatticeRow & {
  selected: boolean;
  status: "ingested" | "morphed" | "filtered_duplicate" | "filtered_low_fit";
  filterReason?: string;
  enrichment?: Enrichment;
  copy?: MorphCopy;
};

export type PersistedBatchSummary = {
  id: string;
  sourceName: string;
  preset: IngestPreset;
  totalRows: number;
  keptRows: number;
  duplicateRows: number;
  lowFitRows: number;
  creditsSavedEst: number;
  minMorphScore: number;
  createdAt: number;
};

export type WorkspaceSnapshot = {
  userId: string;
  credits: number;
  lifetimeGranted: number;
  lifetimeSpent: number;
  creditsSavedLocal: number;
  ledger: PersistedLedgerEntry[];
  activeBatch: PersistedBatchSummary | null;
  leads: PersistedLeadRow[];
  filteredLeads: PersistedLeadRow[];
  aiAvailable: boolean;
  stripeAvailable: boolean;
  demoTopUpAllowed: boolean;
  dbSource: "neon" | "pglite";
};

export async function ensureUserWorkspace(
  userId: string,
  email?: string | null,
  name?: string | null,
): Promise<void> {
  await withTransaction(async (tx) => {
    await tx`
      insert into users (id, email, name, tier)
      values (${userId}, ${email ?? null}, ${name ?? null}, 'free')
      on conflict (id) do update
        set email = coalesce(excluded.email, users.email),
            name = coalesce(excluded.name, users.name),
            updated_at = now()
    `;

    const inserted = await tx<{ user_id: string; credits: number }>`
      insert into credit_balances (user_id, credits, lifetime_granted, lifetime_spent, credits_saved_local)
      values (${userId}, ${CREDIT.starting}, ${CREDIT.starting}, 0, 0)
      on conflict (user_id) do nothing
      returning user_id, credits
    `;

    if (inserted.length > 0) {
      const ledgerId = `grant_open_${userId}_${Date.now()}`;
      await tx`
        insert into credit_ledger (id, user_id, kind, delta, balance_after, note)
        values (${ledgerId}, ${userId}, 'grant', ${CREDIT.starting}, ${CREDIT.starting}, 'Opening allocation')
        on conflict (id) do nothing
      `;
    }
  });
}

function parseJsonCol<T>(val: unknown): T | undefined {
  if (!val) return undefined;
  if (typeof val === "string") {
    try {
      return JSON.parse(val) as T;
    } catch {
      return undefined;
    }
  }
  return val as T;
}

export async function fetchWorkspaceSnapshot(
  userId: string,
  email?: string | null,
  name?: string | null,
): Promise<WorkspaceSnapshot> {
  await ensureUserWorkspace(userId, email, name);
  const sql = await getSql();

  const balRows = await sql<{
    credits: number;
    lifetime_granted: number;
    lifetime_spent: number;
    credits_saved_local: number;
  }>`
    select credits, lifetime_granted, lifetime_spent, credits_saved_local
    from credit_balances
    where user_id = ${userId}
    limit 1
  `;

  const bal = balRows[0] ?? {
    credits: CREDIT.starting,
    lifetime_granted: CREDIT.starting,
    lifetime_spent: 0,
    credits_saved_local: 0,
  };

  const ledgerRows = await sql<{
    id: string;
    kind: "grant" | "purchase" | "morph" | "refund";
    delta: number;
    balance_after: number;
    note: string;
    created_at: string | Date;
  }>`
    select id, kind, delta, balance_after, note, created_at
    from credit_ledger
    where user_id = ${userId}
    order by created_at desc
    limit 50
  `;

  const batchRows = await sql<{
    id: string;
    source_name: string;
    preset: IngestPreset;
    total_rows: number;
    kept_rows: number;
    duplicate_rows: number;
    low_fit_rows: number;
    credits_saved_est: number;
    min_morph_score: number;
    created_at: string | Date;
  }>`
    select id, source_name, preset, total_rows, kept_rows, duplicate_rows, low_fit_rows,
           credits_saved_est, min_morph_score, created_at
    from lead_batches
    where user_id = ${userId}
    order by created_at desc
    limit 1
  `;

  const activeBatchRow = batchRows[0] ?? null;
  const leads: PersistedLeadRow[] = [];
  const filteredLeads: PersistedLeadRow[] = [];

  if (activeBatchRow) {
    const dbLeads = await sql<{
      id: string;
      full_name: string;
      first_name: string;
      last_name: string;
      title: string;
      company: string;
      email: string;
      phone: string;
      linkedin: string;
      domain: string;
      industry: string;
      location: string;
      notes: string;
      x_url: string;
      votes: number;
      topic: string;
      signals_json: unknown;
      status: "ingested" | "morphed" | "filtered_duplicate" | "filtered_low_fit";
      filter_reason: string | null;
      enrichment_json: unknown;
      copy_json: unknown;
    }>`
      select id, full_name, first_name, last_name, title, company, email, phone, linkedin,
             domain, industry, location, notes, x_url, votes, topic, signals_json,
             status, filter_reason, enrichment_json, copy_json
      from leads
      where user_id = ${userId} and batch_id = ${activeBatchRow.id}
      order by morph_score desc, id asc
    `;

    for (const r of dbLeads) {
      const signals = parseJsonCol<SignalVector>(r.signals_json);
      if (!signals) continue;
      const mapped: PersistedLeadRow = {
        atom: {
          id: r.id,
          raw: {},
          firstName: r.first_name,
          lastName: r.last_name,
          fullName: r.full_name,
          title: r.title,
          company: r.company,
          email: r.email,
          phone: r.phone,
          linkedin: r.linkedin,
          domain: r.domain,
          industry: r.industry,
          notes: r.notes,
          location: r.location,
          xUrl: r.x_url,
          votes: r.votes,
          topic: r.topic,
        },
        signals,
        selected: r.status === "ingested" && signals.morphScore >= 70,
        status: r.status,
        filterReason: r.filter_reason ?? undefined,
        enrichment: parseJsonCol<Enrichment>(r.enrichment_json),
        copy: parseJsonCol<MorphCopy>(r.copy_json),
      };
      if (r.status === "filtered_duplicate" || r.status === "filtered_low_fit") {
        filteredLeads.push(mapped);
      } else {
        leads.push(mapped);
      }
    }
  }

  const aiAvailable = Boolean(process.env.XAI_API_KEY?.trim());
  const stripeAvailable = Boolean(process.env.STRIPE_SECRET_KEY?.trim());
  const demoTopUpAllowed = !stripeAvailable && dbSource === "pglite";

  return {
    userId,
    credits: bal.credits,
    lifetimeGranted: bal.lifetime_granted,
    lifetimeSpent: bal.lifetime_spent,
    creditsSavedLocal: bal.credits_saved_local,
    ledger: ledgerRows.map((row) => ({
      id: row.id,
      at: new Date(row.created_at).getTime(),
      kind: row.kind,
      delta: row.delta,
      balanceAfter: row.balance_after,
      note: row.note,
    })),
    activeBatch: activeBatchRow
      ? {
          id: activeBatchRow.id,
          sourceName: activeBatchRow.source_name,
          preset: activeBatchRow.preset,
          totalRows: activeBatchRow.total_rows,
          keptRows: activeBatchRow.kept_rows,
          duplicateRows: activeBatchRow.duplicate_rows,
          lowFitRows: activeBatchRow.low_fit_rows,
          creditsSavedEst: activeBatchRow.credits_saved_est,
          minMorphScore: activeBatchRow.min_morph_score,
          createdAt: new Date(activeBatchRow.created_at).getTime(),
        }
      : null,
    leads,
    filteredLeads,
    aiAvailable,
    stripeAvailable,
    demoTopUpAllowed,
    dbSource,
  };
}

export async function persistIngestBatch(
  userId: string,
  payload: {
    batchId: string;
    sourceName: string;
    preset: IngestPreset;
    minMorphScore: number;
    creditsSavedEst: number;
    kept: LatticeRow[];
    filtered: Array<{ row: LatticeRow; kind: "duplicate" | "low_fit"; reason: string }>;
  },
): Promise<{ creditsSavedLocal: number }> {
  await ensureUserWorkspace(userId);
  const totalRows = payload.kept.length + payload.filtered.length;
  const duplicateRows = payload.filtered.filter((f) => f.kind === "duplicate").length;
  const lowFitRows = payload.filtered.filter((f) => f.kind === "low_fit").length;
  // Ignore client-supplied creditsSavedEst; compute server-side from actual filtered rows.
  const serverCreditsSaved = creditCost(payload.filtered.length, 2);

  return withTransaction(async (tx) => {
    const batchRows = await tx<{ id: string }>`
      insert into lead_batches (
        id, user_id, source_name, preset, total_rows, kept_rows, duplicate_rows,
        low_fit_rows, credits_saved_est, min_morph_score
      )
      values (
        ${payload.batchId}, ${userId}, ${payload.sourceName}, ${payload.preset},
        ${totalRows}, ${payload.kept.length}, ${duplicateRows}, ${lowFitRows},
        ${serverCreditsSaved}, ${payload.minMorphScore}
      )
      on conflict (id) do update
        set kept_rows = excluded.kept_rows,
            duplicate_rows = excluded.duplicate_rows,
            low_fit_rows = excluded.low_fit_rows,
            credits_saved_est = excluded.credits_saved_est,
            min_morph_score = excluded.min_morph_score
        where lead_batches.user_id = excluded.user_id
      returning id
    `;

    if (batchRows.length === 0) {
      throw new Error("FORBIDDEN_CONFLICT");
    }

    const allRows: Array<{
      row: LatticeRow;
      status: "ingested" | "filtered_duplicate" | "filtered_low_fit";
      reason: string | null;
    }> = [
      ...payload.kept.map((row) => ({ row, status: "ingested" as const, reason: null })),
      ...payload.filtered.map((f) => ({
        row: f.row,
        status: f.kind === "duplicate" ? ("filtered_duplicate" as const) : ("filtered_low_fit" as const),
        reason: f.reason,
      })),
    ];

    for (const item of allRows) {
      const a = item.row.atom;
      const s = item.row.signals;
      const ckey = buildCanonicalKey(a);
      await tx`
        insert into leads (
          id, user_id, batch_id, canonical_key, full_name, first_name, last_name,
          title, company, email, phone, linkedin, domain, industry, location, notes,
          x_url, votes, topic, morph_score, persona, company_tier, signals_json,
          status, filter_reason
        )
        values (
          ${a.id}, ${userId}, ${payload.batchId}, ${ckey}, ${a.fullName}, ${a.firstName}, ${a.lastName},
          ${a.title}, ${a.company}, ${a.email}, ${a.phone}, ${a.linkedin}, ${a.domain}, ${a.industry},
          ${a.location}, ${a.notes}, ${a.xUrl}, ${a.votes}, ${a.topic}, ${s.morphScore}, ${s.persona},
          ${s.companyTier}, ${JSON.stringify(s)}::jsonb, ${item.status}, ${item.reason}
        )
        on conflict (user_id, batch_id, id) do update
          set status = excluded.status,
              filter_reason = excluded.filter_reason,
              morph_score = excluded.morph_score,
              signals_json = excluded.signals_json,
              updated_at = now()
      `;
    }

    const updated = await tx<{ credits_saved_local: number }>`
      update credit_balances
      set credits_saved_local = credits_saved_local + ${serverCreditsSaved},
          updated_at = now()
      where user_id = ${userId}
      returning credits_saved_local
    `;
    return { creditsSavedLocal: updated[0]?.credits_saved_local ?? serverCreditsSaved };
  });
}

export async function reserveCreditsAtomically(
  userId: string,
  cost: number,
): Promise<{ ok: true; remainingCredits: number } | { ok: false; error: string }> {
  await ensureUserWorkspace(userId);
  if (cost <= 0) return { ok: false, error: "Invalid credit cost" };
  const sql = await getSql();
  const rows = await sql<{ credits: number }>`
    update credit_balances
    set credits = credits - ${cost},
        lifetime_spent = lifetime_spent + ${cost},
        updated_at = now()
    where user_id = ${userId} and credits >= ${cost}
    returning credits
  `;
  if (rows.length === 0) {
    return { ok: false, error: "Insufficient credits for this batch. Purchase a credit pack in Ledger." };
  }
  return { ok: true, remainingCredits: rows[0]!.credits };
}

export async function refundReservedCredits(userId: string, amount: number): Promise<number> {
  if (amount <= 0) return 0;
  const sql = await getSql();
  const rows = await sql<{ credits: number }>`
    update credit_balances
    set credits = credits + ${amount},
        lifetime_spent = greatest(0, lifetime_spent - ${amount}),
        updated_at = now()
    where user_id = ${userId}
    returning credits
  `;
  return rows[0]?.credits ?? 0;
}

export async function finalizeMorphBatch(
  userId: string,
  params: {
    batchId?: string;
    cost: number;
    remainingCredits: number;
    channels: Channel[];
    results: MorphLeadResult[];
    creditsSavedServerSide: number;
  },
): Promise<void> {
  await withTransaction(async (tx) => {
    const ledgerId = `morph_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const note = `Morphed ${params.results.length} lead${params.results.length === 1 ? "" : "s"} · ${params.channels.join(", ")}`;
    await tx`
      insert into credit_ledger (id, user_id, kind, delta, balance_after, note, batch_id)
      values (${ledgerId}, ${userId}, 'morph', ${-params.cost}, ${params.remainingCredits}, ${note}, ${params.batchId ?? null})
    `;

    if (params.creditsSavedServerSide > 0) {
      await tx`
        update credit_balances
        set credits_saved_local = credits_saved_local + ${params.creditsSavedServerSide},
            updated_at = now()
        where user_id = ${userId}
      `;
    }

    if (params.batchId) {
      for (const item of params.results) {
        await tx`
          update leads
          set status = 'morphed',
              enrichment_json = ${JSON.stringify(item.enrichment)}::jsonb,
              copy_json = coalesce(copy_json, '{}'::jsonb) || ${JSON.stringify(item.channels)}::jsonb,
              updated_at = now()
          where user_id = ${userId} and batch_id = ${params.batchId} and id = ${item.id}
        `;
      }
    }
  });
}

export async function grantPreviewDemoCredits(
  userId: string,
): Promise<{ ok: true; credits: number; entry: PersistedLedgerEntry } | { ok: false; error: string }> {
  const stripeAvailable = Boolean(process.env.STRIPE_SECRET_KEY?.trim());
  if (stripeAvailable || dbSource !== "pglite") {
    return {
      ok: false,
      error: "Demo credit grants are disabled when Stripe or production Postgres is active. Purchase a credit pack instead.",
    };
  }
  await ensureUserWorkspace(userId);
  return withTransaction(async (tx) => {
    const updated = await tx<{ credits: number }>`
      update credit_balances
      set credits = credits + ${CREDIT.grant},
          lifetime_granted = lifetime_granted + ${CREDIT.grant},
          updated_at = now()
      where user_id = ${userId}
      returning credits
    `;
    const newBalance = updated[0]?.credits ?? CREDIT.starting + CREDIT.grant;
    const entryId = `grant_demo_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const note = "Preview sandbox allocation";
    await tx`
      insert into credit_ledger (id, user_id, kind, delta, balance_after, note)
      values (${entryId}, ${userId}, 'grant', ${CREDIT.grant}, ${newBalance}, ${note})
    `;
    return {
      ok: true as const,
      credits: newBalance,
      entry: {
        id: entryId,
        at: Date.now(),
        kind: "grant",
        delta: CREDIT.grant,
        balanceAfter: newBalance,
        note,
      },
    };
  });
}
