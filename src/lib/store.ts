import { create } from "zustand";
import {
  CHANNELS,
  CREDIT,
  compileRoster,
  creditCost,
  type Channel,
  type IngestPreset,
  type LatticeRow,
} from "./helix-lattice";
import { runLocalDedupAndFitGate, type DedupStats, type FilteredLead } from "./dedup-gate";
import {
  PRODUCT_HUNT_SAMPLE_FILENAME,
  PRODUCT_HUNT_SAMPLE_JSON,
  STANDARD_SAMPLE_CSV,
  parseLeadsInput,
} from "./presets";
import { SAMPLE_FILENAME } from "./sample-leads";
import type {
  Enrichment,
  MorphCopy,
  MorphOk,
  SenderProfile,
  Tone,
} from "./morph-types";
import {
  getWorkspaceState,
  requestDemoTopUp,
  saveIngestedBatch,
} from "./workspace-api";

export type ViewId = "pipeline" | "studio" | "ledger";

export type LeadRecord = LatticeRow & {
  selected: boolean;
  status: "ingested" | "morphed" | "filtered_duplicate" | "filtered_low_fit";
  filterReason?: string;
  enrichment?: Enrichment;
  copy?: MorphCopy;
};

export type LedgerEntry = {
  id: string;
  at: number;
  kind: "grant" | "purchase" | "morph" | "refund";
  delta: number;
  balanceAfter?: number;
  note: string;
};

type MorphState = {
  batchId: string;
  preset: IngestPreset;
  minMorphScore: number;
  leads: LeadRecord[];
  filteredLeads: FilteredLead[];
  dedupStats: DedupStats;
  credits: number;
  lifetimeGranted: number;
  lifetimeSpent: number;
  creditsSavedLocal: number;
  channels: Channel[];
  sender: SenderProfile;
  ledger: LedgerEntry[];
  sourceName: string;
  view: ViewId;
  hydrated: boolean;
  syncing: boolean;
  busy: boolean;
  error: string | null;
  studioId: string | null;
  aiAvailable: boolean;
  stripeAvailable: boolean;
  demoTopUpAllowed: boolean;
  dbSource: "neon" | "pglite";

  setView: (view: ViewId) => void;
  hydrate: () => void;
  syncFromServer: () => Promise<void>;
  loadSample: () => void;
  loadProductHuntPreset: () => void;
  ingestInput: (text: string, filename: string, explicitPreset?: IngestPreset) => void;
  setMinMorphScore: (score: number) => void;
  toggleSelect: (id: string) => void;
  selectTop: (n: number) => void;
  clearSelection: () => void;
  setChannels: (channels: Channel[]) => void;
  toggleChannel: (channel: Channel) => void;
  setSender: (patch: Partial<SenderProfile>) => void;
  setStudioId: (id: string | null) => void;
  setBusy: (busy: boolean) => void;
  setError: (error: string | null) => void;
  grantDemoCredits: () => Promise<{ ok: boolean; error?: string }>;
  applyMorph: (res: MorphOk) => void;
  selectedLeads: () => LeadRecord[];
  estimate: () => number;
};

const SENDER_STORAGE_KEY = "leadmorph.sender.v1";

export const DEFAULT_SENDER: SenderProfile = {
  name: "Alex Rivera",
  title: "Founder",
  company: "LeadMorph",
  product: "Helix Lattice — AI lead morphing for outbound teams",
  valueProp:
    "Turn a cold CSV into ranked, channel-ready sequences in one pass — scored, not sprayed.",
  tone: "direct",
};

function buildInitialBatch(
  text: string,
  filename: string,
  preset: IngestPreset,
  minMorphScore: number,
  channels: Channel[],
) {
  const parsed = parseLeadsInput(text, filename, preset);
  const compiled = compileRoster(parsed.rows, parsed.preset);
  const gate = runLocalDedupAndFitGate(compiled, { minMorphScore, channels });
  const leads: LeadRecord[] = gate.kept.map((row) => ({
    ...row,
    selected: row.signals.morphScore >= 70,
    status: "ingested",
  }));
  return {
    batchId: "batch_seed_sample_v1",
    preset: parsed.preset,
    leads,
    filteredLeads: gate.filtered,
    dedupStats: gate.stats,
  };
}

function saveSenderPrefs(sender: SenderProfile, channels: Channel[]) {
  try {
    localStorage.setItem(SENDER_STORAGE_KEY, JSON.stringify({ sender, channels }));
  } catch {
    /* ignore storage errors */
  }
}

const initialChannels: Channel[] = ["email", "linkedin"];
const seed = buildInitialBatch(
  STANDARD_SAMPLE_CSV,
  SAMPLE_FILENAME,
  "standard",
  CREDIT.defaultMinMorphScore,
  initialChannels,
);

export const useMorphStore = create<MorphState>((set, get) => ({
  batchId: seed.batchId,
  preset: seed.preset,
  minMorphScore: CREDIT.defaultMinMorphScore,
  leads: seed.leads,
  filteredLeads: seed.filteredLeads,
  dedupStats: seed.dedupStats,
  credits: CREDIT.starting,
  lifetimeGranted: CREDIT.starting,
  lifetimeSpent: 0,
  creditsSavedLocal: seed.dedupStats.creditsSaved,
  channels: initialChannels,
  sender: DEFAULT_SENDER,
  ledger: [
    {
      id: "grant_seed",
      at: 0,
      kind: "grant",
      delta: CREDIT.starting,
      balanceAfter: CREDIT.starting,
      note: "Opening allocation",
    },
  ],
  sourceName: SAMPLE_FILENAME,
  view: "pipeline",
  hydrated: false,
  syncing: false,
  busy: false,
  error: null,
  studioId: seed.leads[0]?.atom.id ?? null,
  aiAvailable: true,
  stripeAvailable: false,
  demoTopUpAllowed: true,
  dbSource: "pglite",

  setView: (view) => set({ view }),

  hydrate: () => {
    if (get().hydrated) return;
    try {
      const raw = localStorage.getItem(SENDER_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as {
          sender?: Partial<SenderProfile>;
          channels?: Channel[];
        };
        const validChannels = Array.isArray(parsed.channels)
          ? parsed.channels.filter((c): c is Channel => CHANNELS.includes(c)).slice(0, CREDIT.maxChannels)
          : [];
        set({
          sender: { ...DEFAULT_SENDER, ...parsed.sender },
          channels: validChannels.length > 0 ? validChannels : get().channels,
          hydrated: true,
        });
      } else {
        set({ hydrated: true });
      }
    } catch {
      set({ hydrated: true });
    }
    void get().syncFromServer();
  },

  syncFromServer: async () => {
    if (get().syncing) return;
    set({ syncing: true });
    try {
      const snap = await getWorkspaceState();
      if (snap.activeBatch && snap.leads.length + snap.filteredLeads.length > 0) {
        const filteredMapped: FilteredLead[] = snap.filteredLeads.map((r) => ({
          row: { atom: r.atom, signals: r.signals },
          kind: r.status === "filtered_duplicate" ? "duplicate" : "low_fit",
          reason: r.filterReason ?? "Filtered locally",
        }));
        const keptMapped: LeadRecord[] = snap.leads.map((r) => ({
          ...r,
          selected: r.selected,
        }));
        set({
          batchId: snap.activeBatch.id,
          sourceName: snap.activeBatch.sourceName,
          preset: snap.activeBatch.preset,
          minMorphScore: snap.activeBatch.minMorphScore,
          leads: keptMapped,
          filteredLeads: filteredMapped,
          dedupStats: {
            total: snap.activeBatch.totalRows,
            kept: snap.activeBatch.keptRows,
            duplicates: snap.activeBatch.duplicateRows,
            lowFit: snap.activeBatch.lowFitRows,
            creditsSaved: snap.activeBatch.creditsSavedEst,
            channelsAssumed: Math.max(1, get().channels.length),
          },
          studioId: keptMapped[0]?.atom.id ?? null,
          credits: snap.credits,
          lifetimeGranted: snap.lifetimeGranted,
          lifetimeSpent: snap.lifetimeSpent,
          creditsSavedLocal: snap.creditsSavedLocal,
          ledger: snap.ledger,
          aiAvailable: snap.aiAvailable,
          stripeAvailable: snap.stripeAvailable,
          demoTopUpAllowed: snap.demoTopUpAllowed,
          dbSource: snap.dbSource,
          syncing: false,
        });
      } else {
        // Persist initial seed batch to DB so Postgres starts populated
        const state = get();
        set({
          credits: snap.credits,
          lifetimeGranted: snap.lifetimeGranted,
          lifetimeSpent: snap.lifetimeSpent,
          creditsSavedLocal: snap.creditsSavedLocal,
          ledger: snap.ledger,
          aiAvailable: snap.aiAvailable,
          stripeAvailable: snap.stripeAvailable,
          demoTopUpAllowed: snap.demoTopUpAllowed,
          dbSource: snap.dbSource,
          syncing: false,
        });
        await saveIngestedBatch({
          data: {
            batchId: state.batchId,
            sourceName: state.sourceName,
            preset: state.preset,
            minMorphScore: state.minMorphScore,
            creditsSavedEst: state.dedupStats.creditsSaved,
            kept: state.leads.map((l) => ({ atom: l.atom, signals: l.signals })),
            filtered: state.filteredLeads.map((f) => ({
              row: f.row,
              kind: f.kind,
              reason: f.reason,
            })),
          },
        }).catch(() => undefined);
      }
    } catch {
      set({ syncing: false });
    }
  },

  loadSample: () => {
    get().ingestInput(STANDARD_SAMPLE_CSV, SAMPLE_FILENAME, "standard");
  },

  loadProductHuntPreset: () => {
    get().ingestInput(
      PRODUCT_HUNT_SAMPLE_JSON,
      PRODUCT_HUNT_SAMPLE_FILENAME,
      "product_hunt",
    );
  },

  ingestInput: (text, filename, explicitPreset) => {
    const parsed = parseLeadsInput(text, filename, explicitPreset);
    if (parsed.rows.length === 0) {
      set({ error: "No rows found in that CSV or JSON payload." });
      return;
    }
    const minScore = get().minMorphScore;
    const channels = get().channels;
    const compiled = compileRoster(parsed.rows, parsed.preset);
    const gate = runLocalDedupAndFitGate(compiled, {
      minMorphScore: minScore,
      channels,
    });
    const leads: LeadRecord[] = gate.kept.map((row, i) => ({
      ...row,
      selected: i < 3 || row.signals.morphScore >= 75,
      status: "ingested",
    }));
    const batchId = `batch_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

    set({
      batchId,
      preset: parsed.preset,
      leads,
      filteredLeads: gate.filtered,
      dedupStats: gate.stats,
      sourceName: filename,
      studioId: leads[0]?.atom.id ?? null,
      error: null,
      view: "pipeline",
    });

    void saveIngestedBatch({
      data: {
        batchId,
        sourceName: filename,
        preset: parsed.preset,
        minMorphScore: minScore,
        creditsSavedEst: gate.stats.creditsSaved,
        kept: leads.map((l) => ({ atom: l.atom, signals: l.signals })),
        filtered: gate.filtered.map((f) => ({
          row: f.row,
          kind: f.kind,
          reason: f.reason,
        })),
      },
    })
      .then((res) => {
        set({ creditsSavedLocal: res.creditsSavedLocal });
      })
      .catch(() => undefined);
  },

  setMinMorphScore: (score) => {
    const state = get();
    const combined: LatticeRow[] = [
      ...state.leads.map((l) => ({ atom: l.atom, signals: l.signals })),
      ...state.filteredLeads.map((f) => f.row),
    ];
    const prevMorphed = new Map(
      state.leads
        .filter((l) => l.status === "morphed")
        .map((l) => [l.atom.id, l]),
    );
    const prevSelected = new Set(
      state.leads.filter((l) => l.selected).map((l) => l.atom.id),
    );
    const gate = runLocalDedupAndFitGate(combined, {
      minMorphScore: score,
      channels: state.channels,
    });
    const leads: LeadRecord[] = gate.kept.map((row) => {
      const prev = prevMorphed.get(row.atom.id);
      return {
        ...row,
        selected: prevSelected.has(row.atom.id) || row.signals.morphScore >= 75,
        status: prev ? "morphed" : "ingested",
        enrichment: prev?.enrichment,
        copy: prev?.copy,
      };
    });
    set({
      minMorphScore: score,
      leads,
      filteredLeads: gate.filtered,
      dedupStats: gate.stats,
      studioId: leads[0]?.atom.id ?? state.studioId,
    });
    void saveIngestedBatch({
      data: {
        batchId: state.batchId,
        sourceName: state.sourceName,
        preset: state.preset,
        minMorphScore: score,
        creditsSavedEst: gate.stats.creditsSaved,
        kept: leads.map((l) => ({ atom: l.atom, signals: l.signals })),
        filtered: gate.filtered.map((f) => ({
          row: f.row,
          kind: f.kind,
          reason: f.reason,
        })),
      },
    }).catch(() => undefined);
  },

  toggleSelect: (id) => {
    set({
      leads: get().leads.map((l) =>
        l.atom.id === id ? { ...l, selected: !l.selected } : l,
      ),
    });
  },

  selectTop: (n) => {
    const ranked = [...get().leads].sort(
      (a, b) => b.signals.morphScore - a.signals.morphScore,
    );
    const ids = new Set(ranked.slice(0, n).map((l) => l.atom.id));
    set({
      leads: get().leads.map((l) => ({ ...l, selected: ids.has(l.atom.id) })),
    });
  },

  clearSelection: () => {
    set({ leads: get().leads.map((l) => ({ ...l, selected: false })) });
  },

  setChannels: (channels) => {
    set({ channels });
    saveSenderPrefs(get().sender, channels);
  },

  toggleChannel: (channel) => {
    const cur = get().channels;
    const next = cur.includes(channel)
      ? cur.filter((c) => c !== channel)
      : [...cur, channel].filter((c) => CHANNELS.includes(c));
    if (next.length === 0 || next.length > CREDIT.maxChannels) return;
    const filteredCount = get().filteredLeads.length;
    const creditsSaved = filteredCount * creditCost(1, next.length);
    set({
      channels: next,
      dedupStats: {
        ...get().dedupStats,
        creditsSaved,
        channelsAssumed: next.length,
      },
    });
    saveSenderPrefs(get().sender, next);
  },

  setSender: (patch) => {
    const nextSender = { ...get().sender, ...patch };
    set({ sender: nextSender });
    saveSenderPrefs(nextSender, get().channels);
  },

  setStudioId: (id) => set({ studioId: id, view: "studio" }),
  setBusy: (busy) => set({ busy }),
  setError: (error) => set({ error }),

  grantDemoCredits: async () => {
    try {
      const res = await requestDemoTopUp();
      if (!res.ok) return { ok: false, error: res.error };
      set({
        credits: res.credits,
        lifetimeGranted: get().lifetimeGranted + CREDIT.grant,
        ledger: [res.entry, ...get().ledger],
      });
      return { ok: true };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : "Could not grant credits",
      };
    }
  },

  applyMorph: (res) => {
    const byId = new Map(res.leads.map((r) => [r.id, r]));
    const leads = get().leads.map((lead) => {
      const hit = byId.get(lead.atom.id);
      if (!hit) return lead;
      return {
        ...lead,
        status: "morphed" as const,
        enrichment: hit.enrichment,
        copy: { ...lead.copy, ...hit.channels },
      };
    });
    const firstMorphed = leads.find((l) => l.selected && l.status === "morphed");
    const entry: LedgerEntry = {
      id: `morph_${Date.now()}`,
      at: Date.now(),
      kind: "morph",
      delta: -res.chargedCredits,
      balanceAfter: res.remainingCredits,
      note: `Morphed ${res.leads.length} lead${res.leads.length === 1 ? "" : "s"} · ${get().channels.join(", ")}`,
    };
    set({
      leads,
      credits: res.remainingCredits,
      lifetimeSpent: get().lifetimeSpent + res.chargedCredits,
      creditsSavedLocal: get().creditsSavedLocal + res.creditsSavedServerSide,
      ledger: [entry, ...get().ledger],
      view: "studio",
      studioId: firstMorphed?.atom.id ?? get().studioId,
      busy: false,
      error: null,
    });
  },

  selectedLeads: () => get().leads.filter((l) => l.selected),
  estimate: () => creditCost(get().selectedLeads().length, get().channels.length),
}));

export const TONES: { id: Tone; label: string }[] = [
  { id: "direct", label: "Direct" },
  { id: "consultative", label: "Consultative" },
  { id: "bold", label: "Bold" },
];
