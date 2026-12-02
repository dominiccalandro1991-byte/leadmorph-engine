import { useEffect } from "react";
import { Link, createFileRoute } from "@tanstack/react-router";
import { Lock } from "lucide-react";
import { toast } from "sonner";
import { AppShell } from "@/components/app-shell";
import { CopyStudio } from "@/components/copy-studio";
import { DedupSummaryCard } from "@/components/dedup-summary-card";
import { IngestPanel } from "@/components/ingest-panel";
import { LeadTable } from "@/components/lead-table";
import { LedgerPanel } from "@/components/ledger-panel";
import { MorphDock } from "@/components/morph-dock";
import { SenderPanel } from "@/components/sender-panel";
import { Button } from "@/components/ui/button";
import { authEnabled } from "@/lib/auth/client";
import { useCurrentUserState } from "@/lib/auth/use-current-user";
import { useMorphStore } from "@/lib/store";
import { useIsMounted } from "@/lib/use-mounted";

export const Route = createFileRoute("/")({ component: Home });

function Home() {
  const view = useMorphStore((s) => s.view);
  const setView = useMorphStore((s) => s.setView);
  const syncFromServer = useMorphStore((s) => s.syncFromServer);
  const { user, isPending } = useCurrentUserState();
  const mounted = useIsMounted();
  const userId = user?.id;

  useEffect(() => {
    if (!mounted || isPending || !userId) return;
    void syncFromServer();
  }, [mounted, isPending, userId, syncFromServer]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    const checkout = params.get("checkout");
    if (checkout === "success") {
      setView("ledger");
      toast.success("Stripe payment received — syncing non-shrinking credits from Postgres.");
      void syncFromServer();
      window.history.replaceState({}, "", window.location.pathname);
    } else if (checkout === "cancelled") {
      setView("ledger");
      toast.message("Checkout cancelled — your credit balance is unchanged.");
      window.history.replaceState({}, "", window.location.pathname);
    }
  }, [setView, syncFromServer]);

  if (authEnabled && (!mounted || isPending)) {
    return (
      <AppShell>
        <div className="py-16 text-center text-sm text-muted">Verifying session…</div>
      </AppShell>
    );
  }

  if (authEnabled && !user) {
    return (
      <AppShell>
        <div className="mx-auto max-w-lg rounded-xl border border-border bg-surface p-6 text-center sm:p-8">
          <div className="mx-auto grid size-12 place-items-center rounded-full border border-accent/40 bg-bg text-accent">
            <Lock className="size-5" />
          </div>
          <h1 className="mt-4 font-display text-3xl">Sign in to LeadMorph</h1>
          <p className="mt-2 text-sm text-muted">
            Authentication is enabled. Sign in to load your Postgres lead pipeline, local
            dedup savings, and non-shrinking credit balance.
          </p>
          <Button asChild className="mt-6 min-h-11 px-6">
            <Link to="/login">Sign in or create account</Link>
          </Button>
        </div>
      </AppShell>
    );
  }

  return (
    <AppShell>
      {view === "pipeline" && <PipelineView />}
      {view === "studio" && <CopyStudio />}
      {view === "ledger" && <LedgerPanel />}
    </AppShell>
  );
}

function PipelineView() {
  return (
    <div className="stagger-in flex flex-col gap-6">
      <div>
        <p className="text-[11px] tracking-widest text-muted uppercase">Pipeline</p>
        <h1 className="mt-1 font-display text-4xl sm:text-5xl">Score the roster. Morph the send.</h1>
        <p className="mt-3 max-w-xl text-sm text-muted sm:text-base">
          Helix Lattice ranks every lead on seniority, completeness, reach, and company gravity —
          filtering duplicates locally before compiling channel-ready copy.
        </p>
      </div>
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,340px)]">
        <div className="flex min-w-0 flex-col gap-4">
          <IngestPanel />
          <DedupSummaryCard />
          <LeadTable />
        </div>
        <div className="flex min-w-0 flex-col gap-4 lg:sticky lg:top-24 lg:self-start">
          <MorphDock />
          <SenderPanel />
        </div>
      </div>
    </div>
  );
}
