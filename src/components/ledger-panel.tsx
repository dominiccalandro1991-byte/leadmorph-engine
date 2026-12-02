import { useState } from "react";
import { format } from "date-fns";
import { ArrowUpRight, CheckCircle2, ShieldCheck, Sparkles } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { CREDIT, CREDIT_PACKS, type CreditPackId } from "@/lib/helix-lattice";
import { useMorphStore } from "@/lib/store";
import { useIsMounted } from "@/lib/use-mounted";
import { createCreditPackCheckout } from "@/lib/workspace-api";
import { cn } from "@/lib/utils";

const PACK_ORDER: CreditPackId[] = ["starter", "growth", "scale"];

const KIND_LABEL = {
  grant: "Grant",
  purchase: "Pack",
  morph: "Morph",
  refund: "Refund",
} as const;

export function LedgerPanel() {
  const ledger = useMorphStore((s) => s.ledger);
  const credits = useMorphStore((s) => s.credits);
  const lifetimeGranted = useMorphStore((s) => s.lifetimeGranted);
  const lifetimeSpent = useMorphStore((s) => s.lifetimeSpent);
  const creditsSavedLocal = useMorphStore((s) => s.creditsSavedLocal);
  const stripeAvailable = useMorphStore((s) => s.stripeAvailable);
  const demoTopUpAllowed = useMorphStore((s) => s.demoTopUpAllowed);
  const grantDemoCredits = useMorphStore((s) => s.grantDemoCredits);

  const [checkingOutPack, setCheckingOutPack] = useState<CreditPackId | null>(null);
  const [grantingDemo, setGrantingDemo] = useState(false);
  const mounted = useIsMounted();

  async function handleCheckout(packId: CreditPackId) {
    setCheckingOutPack(packId);
    try {
      const res = await createCreditPackCheckout({ data: { packId } });
      if (!res.ok) {
        toast.error(res.error);
        setCheckingOutPack(null);
        return;
      }
      window.location.assign(res.url);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not start Stripe Checkout");
      setCheckingOutPack(null);
    }
  }

  async function handleDemoTopUp() {
    setGrantingDemo(true);
    const res = await grantDemoCredits();
    setGrantingDemo(false);
    if (!res.ok) {
      toast.error(res.error ?? "Sandbox top-up unavailable");
      return;
    }
    toast.success(`Added ${CREDIT.grant} sandbox credits`);
  }

  return (
    <div className="stagger-in flex flex-col gap-6">
      <section className="rounded-xl border border-accent/35 bg-surface p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="max-w-2xl">
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="accent" className="gap-1.5">
                <ShieldCheck className="size-3.5" />
                Non-Shrinking Credit Guarantee
              </Badge>
              <span className="text-xs text-muted">Zero silent 20% cuts · Never expires</span>
            </div>
            <h1 className="mt-2 font-display text-3xl sm:text-4xl">
              Transparent credits. Zero duplicate billing.
            </h1>
            <p className="mt-2 text-sm text-muted">
              Every credit pack delivers 100% of its face-value allocation. Local deduplication and
              fit gating block duplicates and low-fit rows before{" "}
              <code className="font-mono text-xs text-fg">XAI_API_KEY</code> copy runs — so you
              only spend credits on unique, reachable leads.
            </p>
          </div>

          <div className="rounded-lg border border-border bg-bg px-4 py-3 text-right">
            <p className="text-[11px] tracking-widest text-muted uppercase">Saved locally</p>
            <p className="mt-1 font-mono text-2xl font-medium tabular-nums text-accent">
              {creditsSavedLocal} cr
            </p>
            <p className="text-xs text-muted">Protected from XAI spend</p>
          </div>
        </div>

        <div className="mt-5 grid gap-3 md:grid-cols-3">
          {PACK_ORDER.map((id) => {
            const pack = CREDIT_PACKS[id];
            const isLoading = checkingOutPack === id;
            return (
              <div
                key={pack.id}
                className={cn(
                  "flex flex-col justify-between rounded-xl border bg-bg p-4",
                  pack.highlight ? "border-accent/60" : "border-border",
                )}
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <p className="font-display text-xl">{pack.name}</p>
                    {pack.highlight && <Badge variant="accent">Best value</Badge>}
                  </div>
                  <div className="mt-3 flex items-baseline gap-2">
                    <span className="font-mono text-3xl font-medium tabular-nums">
                      {pack.credits.toLocaleString()}
                    </span>
                    <span className="text-sm text-muted">credits</span>
                  </div>
                  <p className="mt-1 font-mono text-sm text-accent">
                    {pack.priceLabel} <span className="text-muted">({pack.perCreditLabel})</span>
                  </p>
                  <p className="mt-2 text-xs text-muted">{pack.description}</p>
                  <ul className="mt-3 space-y-1.5 text-xs text-muted">
                    <li className="flex items-center gap-1.5">
                      <CheckCircle2 className="size-3.5 shrink-0 text-accent" />
                      100% non-shrinking balance
                    </li>
                    <li className="flex items-center gap-1.5">
                      <CheckCircle2 className="size-3.5 shrink-0 text-accent" />
                      0 cr charged on filtered duplicates
                    </li>
                  </ul>
                </div>

                <Button
                  type="button"
                  variant={pack.highlight ? "default" : "outline"}
                  className="mt-4 min-h-11 w-full"
                  disabled={checkingOutPack !== null}
                  onClick={() => void handleCheckout(pack.id)}
                >
                  {isLoading
                    ? "Redirecting to Stripe…"
                    : stripeAvailable
                      ? `Buy ${pack.name} · ${pack.priceLabel}`
                      : `Checkout ${pack.name} · ${pack.priceLabel}`}
                  <ArrowUpRight className="size-4" />
                </Button>
              </div>
            );
          })}
        </div>

        {!stripeAvailable && (
          <p className="mt-3 text-xs text-muted">
            Stripe Checkout requires <code className="font-mono text-fg">STRIPE_SECRET_KEY</code>{" "}
            and <code className="font-mono text-fg">STRIPE_WEBHOOK_SECRET</code> configured in your
            server environment.
          </p>
        )}
      </section>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,300px)_minmax(0,1fr)]">
        <Card className="h-fit">
          <CardHeader>
            <p className="text-[11px] tracking-widest text-muted uppercase">Meter</p>
            <CardTitle className="font-mono text-4xl tabular-nums">{credits}</CardTitle>
            <p className="text-sm text-muted">credits remaining</p>
          </CardHeader>
          <CardContent className="flex flex-col gap-3 text-sm">
            <div className="flex justify-between">
              <span className="text-muted">Lifetime granted &amp; bought</span>
              <span className="font-mono tabular-nums">{lifetimeGranted}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted">Lifetime spent</span>
              <span className="font-mono tabular-nums">{lifetimeSpent}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted">Saved by local dedup</span>
              <span className="font-mono tabular-nums text-accent">{creditsSavedLocal}</span>
            </div>
            <div className="flex justify-between border-t border-border pt-3">
              <span className="text-muted">Enrich</span>
              <span className="font-mono tabular-nums">{CREDIT.enrich} / lead</span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted">Copy</span>
              <span className="font-mono tabular-nums">{CREDIT.copyPerChannel} / channel</span>
            </div>
            {demoTopUpAllowed && (
              <Button
                type="button"
                variant="outline"
                className="mt-1 min-h-11"
                disabled={grantingDemo}
                onClick={() => void handleDemoTopUp()}
              >
                <Sparkles className="size-4" />
                {grantingDemo ? "Granting…" : `Add ${CREDIT.grant} sandbox credits`}
              </Button>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <p className="text-[11px] tracking-widest text-muted uppercase">History</p>
            <CardTitle>Postgres usage ledger</CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            {ledger.length === 0 ? (
              <p className="px-5 pb-5 text-sm text-muted">No movements yet.</p>
            ) : (
              <ul className="divide-y divide-border">
                {ledger.map((entry) => (
                  <li key={entry.id} className="flex items-start justify-between gap-3 px-5 py-3">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge variant="outline">{KIND_LABEL[entry.kind]}</Badge>
                        <p className="text-sm">{entry.note}</p>
                      </div>
                      <p className="mt-1 font-mono text-xs text-muted">
                        {mounted && entry.at > 0
                          ? format(entry.at, "MMM d, HH:mm")
                          : "Opening allocation"}
                        {typeof entry.balanceAfter === "number"
                          ? ` · Bal ${entry.balanceAfter} cr`
                          : ""}
                      </p>
                    </div>
                    <p
                      className={cn(
                        "shrink-0 font-mono text-sm tabular-nums",
                        entry.delta < 0 ? "text-danger" : "text-accent",
                      )}
                    >
                      {entry.delta > 0 ? "+" : ""}
                      {entry.delta}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
