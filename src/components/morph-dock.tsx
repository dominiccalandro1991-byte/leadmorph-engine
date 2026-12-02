import { useEffect, useRef, useState } from "react";
import { AlertTriangle, GitMerge, ShieldCheck } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { CREDIT, creditCost } from "@/lib/helix-lattice";
import { morphLeads } from "@/lib/morph-api";
import { useMorphStore } from "@/lib/store";
import type { MorphLeadInput } from "@/lib/morph-types";

export function MorphDock() {
  const batchId = useMorphStore((s) => s.batchId);
  const minMorphScore = useMorphStore((s) => s.minMorphScore);
  const leads = useMorphStore((s) => s.leads);
  const filteredLeads = useMorphStore((s) => s.filteredLeads);
  const dedupStats = useMorphStore((s) => s.dedupStats);
  const channels = useMorphStore((s) => s.channels);
  const credits = useMorphStore((s) => s.credits);
  const sender = useMorphStore((s) => s.sender);
  const busy = useMorphStore((s) => s.busy);
  const aiAvailable = useMorphStore((s) => s.aiAvailable);
  const demoTopUpAllowed = useMorphStore((s) => s.demoTopUpAllowed);
  const setBusy = useMorphStore((s) => s.setBusy);
  const applyMorph = useMorphStore((s) => s.applyMorph);
  const grantDemoCredits = useMorphStore((s) => s.grantDemoCredits);
  const setView = useMorphStore((s) => s.setView);
  const error = useMorphStore((s) => s.error);
  const setError = useMorphStore((s) => s.setError);
  const [ran, setRan] = useState(false);
  const [toppingUp, setToppingUp] = useState(false);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  const selectedLeads = leads.filter((l) => l.selected);
  const capped = selectedLeads.slice(0, CREDIT.maxLeads);
  const cost = creditCost(capped.length, channels.length);
  const blocked =
    !aiAvailable ||
    capped.length === 0 ||
    channels.length === 0 ||
    cost > credits ||
    capped.length > CREDIT.maxLeads;

  async function run() {
    if (blocked || busy) return;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setBusy(true);
    setError(null);
    setRan(true);

    const payload = {
      batchId,
      minMorphScore,
      sender,
      channels,
      leads: capped.map(
        (l): MorphLeadInput => ({
          id: l.atom.id,
          fullName: l.atom.fullName,
          title: l.atom.title,
          company: l.atom.company,
          email: l.atom.email,
          phone: l.atom.phone,
          linkedin: l.atom.linkedin,
          domain: l.atom.domain,
          industry: l.atom.industry,
          location: l.atom.location,
          notes: l.atom.notes,
          xUrl: l.atom.xUrl,
          votes: l.atom.votes,
          topic: l.atom.topic,
          persona: l.signals.persona,
          morphScore: l.signals.morphScore,
          painSeed: l.signals.inferredPain,
          hookSeed: l.signals.hookSeed,
        }),
      ),
    };

    try {
      const res = await morphLeads({ data: payload });
      if (controller.signal.aborted) return;
      if (!res.ok) {
        setError(res.error);
        setBusy(false);
        toast.error(res.error);
        return;
      }
      applyMorph(res);
      const savedNote =
        res.creditsSavedServerSide > 0
          ? ` (${res.creditsSavedServerSide} cr saved by dedup gate)`
          : "";
      toast.success(
        `Morphed ${res.leads.length} lead${res.leads.length === 1 ? "" : "s"} · -${res.chargedCredits} cr${savedNote}`,
      );
    } catch (err) {
      if (controller.signal.aborted) return;
      const msg = err instanceof Error ? err.message : "Morph failed";
      setError(msg);
      setBusy(false);
      toast.error(msg);
    }
  }

  async function handleTopUp() {
    if (!demoTopUpAllowed) {
      setView("ledger");
      return;
    }
    setToppingUp(true);
    const res = await grantDemoCredits();
    setToppingUp(false);
    if (!res.ok) {
      toast.error(res.error ?? "Unable to grant sandbox credits");
      return;
    }
    toast.success(`Added ${CREDIT.grant} sandbox credits`);
  }

  return (
    <div className="rounded-xl border border-border bg-surface p-5">
      <p className="text-[11px] tracking-widest text-muted uppercase">Morph</p>
      <h2 className="mt-1 font-display text-2xl">Run the lattice</h2>
      <p className="mt-2 text-sm text-muted">
        Enrichment plus channel copy. {CREDIT.enrich} cr enrich, {CREDIT.copyPerChannel} cr per
        channel, cap {CREDIT.maxLeads} leads/pass.
      </p>

      <dl className="mt-4 grid grid-cols-2 gap-3 text-sm">
        <div>
          <dt className="text-muted">Selected</dt>
          <dd className="font-mono tabular-nums">
            {capped.length}
            {selectedLeads.length > CREDIT.maxLeads ? ` of ${selectedLeads.length}` : ""}
          </dd>
        </div>
        <div>
          <dt className="text-muted">Channels</dt>
          <dd className="font-mono tabular-nums">{channels.length}</dd>
        </div>
        <div>
          <dt className="text-muted">Estimate</dt>
          <dd className="font-mono tabular-nums">{cost} cr</dd>
        </div>
        <div>
          <dt className="text-muted">Balance</dt>
          <dd className="font-mono tabular-nums">{credits} cr</dd>
        </div>
      </dl>

      {filteredLeads.length > 0 && (
        <div className="mt-3 flex items-center gap-2 rounded-lg border border-accent/25 bg-bg px-3 py-2 text-xs text-accent">
          <ShieldCheck className="size-4 shrink-0" />
          <span>
            {filteredLeads.length} duplicate/low-fit lead
            {filteredLeads.length === 1 ? "" : "s"} excluded ({dedupStats.creditsSaved} cr saved)
          </span>
        </div>
      )}

      {!aiAvailable && (
        <div className="mt-3 flex items-start gap-2 rounded-lg border border-warn/40 bg-bg px-3 py-2 text-xs text-warn">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" />
          <span>
            Server <code className="font-mono">XAI_API_KEY</code> is unset. Scoring and local
            dedup work now; configure <code className="font-mono">XAI_API_KEY</code> to generate
            live copy.
          </span>
        </div>
      )}

      {selectedLeads.length > CREDIT.maxLeads && (
        <p className="mt-3 text-xs text-warn">
          Only the first {CREDIT.maxLeads} selected leads will run this pass.
        </p>
      )}
      {cost > credits && (
        <p className="mt-3 text-xs text-warn">Not enough credits for this batch.</p>
      )}
      {error && ran && <p className="mt-3 text-sm text-danger">{error}</p>}

      <div className="mt-5 flex flex-col gap-2 sm:flex-row">
        <Button
          type="button"
          className="min-h-11 flex-1"
          disabled={blocked || busy}
          onClick={() => void run()}
        >
          <GitMerge />
          {busy ? "Morphing…" : "Morph copy"}
        </Button>
        <Button
          type="button"
          variant="outline"
          className="min-h-11"
          disabled={toppingUp}
          onClick={() => void handleTopUp()}
        >
          {demoTopUpAllowed
            ? toppingUp
              ? "Adding…"
              : `+${CREDIT.grant} sandbox`
            : "Buy packs"}
        </Button>
      </div>
    </div>
  );
}
