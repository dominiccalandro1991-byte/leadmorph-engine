import { useState } from "react";
import { ChevronDown, ChevronUp, ShieldCheck, Sparkles } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { useMorphStore } from "@/lib/store";
import { cn } from "@/lib/utils";

const THRESHOLDS = [35, 45, 55, 65] as const;

export function DedupSummaryCard() {
  const dedupStats = useMorphStore((s) => s.dedupStats);
  const filteredLeads = useMorphStore((s) => s.filteredLeads);
  const minMorphScore = useMorphStore((s) => s.minMorphScore);
  const setMinMorphScore = useMorphStore((s) => s.setMinMorphScore);
  const creditsSavedLocal = useMorphStore((s) => s.creditsSavedLocal);
  const [expanded, setExpanded] = useState(false);

  return (
    <Card className="border-accent/30 bg-surface">
      <CardContent className="flex flex-col gap-4 pt-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 text-[11px] font-medium tracking-widest text-accent uppercase">
                <ShieldCheck className="size-3.5" />
                Local Pre-LLM Dedup & Fit Gate
              </span>
              <Badge variant="accent">0 XAI waste</Badge>
            </div>
            <h2 className="mt-1 font-display text-xl sm:text-2xl">
              Duplicates & Low-Fit Leads Filtered Locally (XAI Credits Saved)
            </h2>
            <p className="mt-1 text-sm text-muted">
              Canonical email/domain/handle hashing + TF-IDF cosine similarity + 6-axis MorphScore
              threshold run locally before <code className="font-mono text-xs text-fg">grok-4.5</code>{" "}
              is ever called.
            </p>
          </div>
          <div className="rounded-lg border border-accent/30 bg-bg px-3.5 py-2.5 text-right">
            <p className="font-mono text-2xl font-medium tabular-nums text-accent">
              {dedupStats.creditsSaved} cr
            </p>
            <p className="text-[11px] tracking-wide text-muted uppercase">Saved this batch</p>
          </div>
        </div>

        <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Stat label="Input rows" value={dedupStats.total} />
          <Stat label="Unique high-fit" value={dedupStats.kept} accent />
          <Stat label="Duplicates blocked" value={dedupStats.duplicates} warn={dedupStats.duplicates > 0} />
          <Stat
            label="Low-fit filtered"
            value={dedupStats.lowFit}
            sub={`Lifetime saved: ${creditsSavedLocal} cr`}
          />
        </dl>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs text-muted">Fit gate minimum MorphScore:</span>
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Minimum MorphScore fit gate">
              {THRESHOLDS.map((score) => (
                <button
                  key={score}
                  type="button"
                  onClick={() => setMinMorphScore(score)}
                  className={cn(
                    "min-h-11 min-w-11 rounded-md border px-3 font-mono text-xs tabular-nums transition-colors",
                    minMorphScore === score
                      ? "border-accent bg-accent text-accent-fg font-medium"
                      : "border-border bg-bg text-muted hover:text-fg",
                  )}
                >
                  {score}+
                </button>
              ))}
            </div>
          </div>

          {filteredLeads.length > 0 && (
            <button
              type="button"
              onClick={() => setExpanded((v) => !v)}
              aria-expanded={expanded}
              className="inline-flex min-h-11 items-center gap-1.5 rounded-md border border-border px-3 text-xs font-medium text-fg hover:bg-surface-2"
            >
              <Sparkles className="size-3.5 text-accent" />
              {expanded ? "Hide" : "Inspect"} {filteredLeads.length} filtered row
              {filteredLeads.length === 1 ? "" : "s"}
              {expanded ? <ChevronUp className="size-3.5" /> : <ChevronDown className="size-3.5" />}
            </button>
          )}
        </div>

        {expanded && filteredLeads.length > 0 && (
          <ul className="divide-y divide-border rounded-lg border border-border bg-bg">
            {filteredLeads.map((item) => (
              <li
                key={item.row.atom.id}
                className="flex flex-col gap-1 px-3.5 py-2.5 text-xs sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="min-w-0">
                  <span className="font-medium text-fg">{item.row.atom.fullName}</span>
                  {item.row.atom.company && (
                    <span className="text-muted"> · {item.row.atom.company}</span>
                  )}
                  <p className="mt-0.5 text-muted">{item.reason}</p>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <Badge variant="outline">
                    {item.kind === "duplicate" ? "Duplicate" : "Low fit"}
                  </Badge>
                  <span className="font-mono tabular-nums text-muted">
                    {item.row.signals.morphScore}
                  </span>
                </div>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

function Stat({
  label,
  value,
  sub,
  accent,
  warn,
}: {
  label: string;
  value: number;
  sub?: string;
  accent?: boolean;
  warn?: boolean;
}) {
  return (
    <div className="rounded-lg border border-border bg-bg px-3 py-2.5">
      <dt className="text-[11px] tracking-wide text-muted uppercase">{label}</dt>
      <dd
        className={cn(
          "mt-1 font-mono text-xl font-medium tabular-nums",
          accent ? "text-accent" : warn ? "text-warn" : "text-fg",
        )}
      >
        {value}
      </dd>
      {sub && <p className="mt-0.5 truncate text-[11px] text-subtle">{sub}</p>}
    </div>
  );
}
