import { useMemo, useState } from "react";
import { Check, Copy, ExternalLink } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { SignalLegend } from "@/components/signal-helix";
import { CHANNELS, type Channel } from "@/lib/helix-lattice";
import { useMorphStore } from "@/lib/store";
import { toCsv } from "@/lib/csv";
import type { MorphCopy } from "@/lib/morph-types";
import { cn } from "@/lib/utils";

const CHANNEL_LABEL: Record<Channel, string> = {
  email: "Email",
  linkedin: "LinkedIn",
  call: "Call",
  sms: "SMS",
};

function safeHttpUrl(url: string): string | null {
  const trimmed = url.trim();
  if (!trimmed) return null;
  const candidate = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const parsed = new URL(candidate);
    return parsed.protocol === "https:" || parsed.protocol === "http:" ? parsed.toString() : null;
  } catch {
    return null;
  }
}

export function CopyStudio() {
  const leads = useMorphStore((s) => s.leads);
  const studioId = useMorphStore((s) => s.studioId);
  const setStudioId = useMorphStore((s) => s.setStudioId);
  const setView = useMorphStore((s) => s.setView);
  const lead = leads.find((l) => l.atom.id === studioId) ?? leads[0];

  if (!lead) {
    return (
      <div className="rounded-xl border border-dashed border-border px-5 py-16 text-center">
        <p className="font-display text-2xl">Studio is empty</p>
        <p className="mt-2 text-sm text-muted">Ingest a roster, then morph a batch.</p>
        <Button className="mt-4 min-h-11" variant="outline" onClick={() => setView("pipeline")}>
          Back to pipeline
        </Button>
      </div>
    );
  }

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,280px)_minmax(0,1fr)]">
      <div className="lg:hidden">
        <label htmlFor="studio-lead-select" className="mb-1.5 block text-xs text-muted uppercase">
          Active lead ({leads.length})
        </label>
        <select
          id="studio-lead-select"
          value={lead.atom.id}
          onChange={(e) => setStudioId(e.target.value)}
          className="h-11 w-full rounded-md border border-border bg-surface px-3 text-sm text-fg focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:outline-none"
        >
          {leads.map((row) => (
            <option key={row.atom.id} value={row.atom.id}>
              {row.atom.fullName} — {row.signals.morphScore}
              {row.status === "morphed" ? " (Morphed)" : ""}
            </option>
          ))}
        </select>
      </div>

      <Card className="hidden h-fit lg:block">
        <CardHeader>
          <p className="text-[11px] tracking-widest text-muted uppercase">Roster</p>
          <CardTitle className="text-lg">Leads</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-1 p-2 pt-0">
          {leads.map((row) => (
            <button
              key={row.atom.id}
              type="button"
              onClick={() => setStudioId(row.atom.id)}
              className={cn(
                "flex min-h-11 items-center justify-between gap-2 rounded-md px-3 py-2 text-left text-sm",
                row.atom.id === lead.atom.id ? "bg-surface-2 text-fg" : "text-muted hover:text-fg",
              )}
            >
              <span className="truncate">{row.atom.fullName}</span>
              <span className="shrink-0 font-mono text-xs tabular-nums text-accent">
                {row.signals.morphScore}
              </span>
            </button>
          ))}
        </CardContent>
      </Card>

      <LeadDetail leadId={lead.atom.id} />
    </div>
  );
}

function LeadDetail({ leadId }: { leadId: string }) {
  const lead = useMorphStore((s) => s.leads.find((l) => l.atom.id === leadId));
  const channels = useMorphStore((s) => s.channels);
  if (!lead) return null;
  const { atom, signals, enrichment, copy } = lead;
  const available = CHANNELS.filter((ch) => Boolean(copy?.[ch]) || channels.includes(ch));
  const defaultCh = available[0] ?? "email";
  const safeX = safeHttpUrl(atom.xUrl);
  const safeDomain = safeHttpUrl(atom.domain);

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <Card>
        <CardHeader className="gap-3">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="text-[11px] tracking-widest text-muted uppercase">Subject</p>
              <CardTitle className="mt-1 text-2xl sm:text-3xl">{atom.fullName}</CardTitle>
              <p className="mt-1 text-sm text-muted">
                {atom.title}
                {atom.company ? ` · ${atom.company}` : ""}
                {atom.domain ? ` · ${atom.domain}` : ""}
                {atom.location ? ` · ${atom.location}` : ""}
              </p>
            </div>
            <div className="text-left sm:text-right">
              <p className="font-mono text-3xl tabular-nums text-accent">{signals.morphScore}</p>
              <p className="text-[11px] tracking-wide text-muted uppercase">MorphScore</p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="outline">{signals.persona}</Badge>
            <Badge variant="outline" className="capitalize">
              {signals.companyTier}
            </Badge>
            {atom.topic && <Badge variant="outline">{atom.topic}</Badge>}
            {atom.votes > 0 && <Badge variant="outline">{atom.votes} votes</Badge>}
            {lead.status === "morphed" && <Badge variant="accent">Morphed</Badge>}
            {safeDomain && (
              <a
                href={safeDomain}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-11 items-center gap-1 rounded-md border border-border px-3 text-xs text-muted hover:text-fg"
              >
                Site <ExternalLink className="size-3" />
              </a>
            )}
            {safeX && (
              <a
                href={safeX}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-11 items-center gap-1 rounded-md border border-border px-3 text-xs text-muted hover:text-fg"
              >
                X profile <ExternalLink className="size-3" />
              </a>
            )}
          </div>
        </CardHeader>
        <CardContent className="grid gap-6 sm:grid-cols-2">
          <div className="min-w-0">
            <p className="text-[11px] tracking-widest text-muted uppercase">Lattice</p>
            <div className="mt-3">
              <SignalLegend signals={signals} />
            </div>
            <p className="mt-4 text-sm text-muted">{signals.inferredPain}</p>
          </div>
          <div className="min-w-0">
            <p className="text-[11px] tracking-widest text-muted uppercase">Enrichment</p>
            {enrichment ? (
              <dl className="mt-3 space-y-3 text-sm">
                <Row k="Persona" v={enrichment.persona} />
                <Row k="Pain" v={enrichment.pain} />
                <Row k="Hook" v={enrichment.hook} />
                <Row k="Proof" v={enrichment.proofAngle} />
                <Row k="Company" v={enrichment.companySnapshot} />
              </dl>
            ) : (
              <p className="mt-3 text-sm text-muted">
                Run Morph to write enrichment and channel copy for this lead.
              </p>
            )}
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <p className="text-[11px] tracking-widest text-muted uppercase">Copy</p>
          <CardTitle>Channel output</CardTitle>
        </CardHeader>
        <CardContent>
          <Tabs defaultValue={defaultCh}>
            <TabsList className="w-full justify-start overflow-x-auto">
              {available.map((ch) => (
                <TabsTrigger key={ch} value={ch} className="min-h-11 px-4">
                  {CHANNEL_LABEL[ch]}
                </TabsTrigger>
              ))}
            </TabsList>
            {available.map((ch) => (
              <TabsContent key={ch} value={ch}>
                <ChannelPane channel={ch} copy={copy} />
              </TabsContent>
            ))}
          </Tabs>
          <ExportBar />
        </CardContent>
      </Card>
    </div>
  );
}

function Row({ k, v }: { k: string; v: string }) {
  return (
    <div>
      <dt className="text-xs text-muted">{k}</dt>
      <dd className="mt-0.5 break-words">{v || "—"}</dd>
    </div>
  );
}

function ChannelPane({ channel, copy }: { channel: Channel; copy?: MorphCopy }) {
  if (!copy || !copy[channel]) {
    return (
      <p className="text-sm text-muted">
        No {CHANNEL_LABEL[channel]} copy yet. Select the channel and run Morph.
      </p>
    );
  }
  if (channel === "email" && copy.email) {
    return (
      <div className="flex flex-col gap-4">
        <CopyBlock label="Subject" text={copy.email.subject} />
        <CopyBlock label="Body" text={copy.email.body} multiline />
        {copy.email.ps && <CopyBlock label="P.S." text={copy.email.ps} />}
      </div>
    );
  }
  if (channel === "linkedin" && copy.linkedin) {
    return (
      <div className="flex flex-col gap-4">
        <CopyBlock label="Connection note" text={copy.linkedin.connectionNote} />
        <CopyBlock label="Follow-up" text={copy.linkedin.followUp} multiline />
      </div>
    );
  }
  if (channel === "call" && copy.call) {
    return (
      <div className="flex flex-col gap-4">
        <CopyBlock label="Opener" text={copy.call.opener} />
        <CopyBlock
          label="Discovery"
          text={copy.call.discovery.map((q, i) => `${i + 1}. ${q}`).join("\n")}
          multiline
        />
        <CopyBlock label="Close" text={copy.call.close} />
      </div>
    );
  }
  if (channel === "sms" && copy.sms) {
    return <CopyBlock label="SMS" text={copy.sms.text} />;
  }
  return null;
}

function CopyBlock({
  label,
  text,
  multiline,
}: {
  label: string;
  text: string;
  multiline?: boolean;
}) {
  const [copied, setCopied] = useState(false);

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      toast.success("Copied to clipboard");
      window.setTimeout(() => setCopied(false), 1200);
    } catch {
      toast.error("Clipboard blocked by browser — select text manually to copy.");
    }
  }

  return (
    <div>
      <div className="mb-1.5 flex items-center justify-between gap-2">
        <p className="text-xs text-muted">{label}</p>
        <Button
          type="button"
          variant="ghost"
          className="min-h-11 px-3 text-sm"
          onClick={() => void handleCopy()}
        >
          {copied ? <Check /> : <Copy />}
          {copied ? "Copied" : "Copy"}
        </Button>
      </div>
      <pre
        className={cn(
          "rounded-md border border-border bg-bg p-3 font-sans text-sm break-words whitespace-pre-wrap text-fg",
          !multiline && "font-medium",
        )}
      >
        {text}
      </pre>
    </div>
  );
}

function ExportBar() {
  const allLeads = useMorphStore((s) => s.leads);
  const leads = allLeads.filter((l) => l.status === "morphed");
  const csv = useMemo(() => {
    const rows = leads.map((l) => ({
      name: l.atom.fullName,
      company: l.atom.company,
      domain: l.atom.domain,
      title: l.atom.title,
      score: String(l.signals.morphScore),
      persona: l.enrichment?.persona ?? l.signals.persona,
      email_subject: l.copy?.email?.subject ?? "",
      email_body: l.copy?.email?.body ?? "",
      linkedin_note: l.copy?.linkedin?.connectionNote ?? "",
      call_opener: l.copy?.call?.opener ?? "",
      sms: l.copy?.sms?.text ?? "",
    }));
    return toCsv(
      [
        "name",
        "company",
        "domain",
        "title",
        "score",
        "persona",
        "email_subject",
        "email_body",
        "linkedin_note",
        "call_opener",
        "sms",
      ],
      rows,
    );
  }, [leads]);

  if (leads.length === 0) return null;

  return (
    <div className="mt-6 flex flex-wrap gap-2 border-t border-border pt-4">
      <Button
        type="button"
        variant="outline"
        className="min-h-11"
        onClick={() => {
          const blob = new Blob([csv], { type: "text/csv" });
          const url = URL.createObjectURL(blob);
          const a = document.createElement("a");
          a.href = url;
          a.download = "leadmorph-copy.csv";
          a.click();
          URL.revokeObjectURL(url);
        }}
      >
        Export CSV
      </Button>
      <Button
        type="button"
        variant="ghost"
        className="min-h-11"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(csv);
            toast.success("CSV copied");
          } catch {
            toast.error("Clipboard blocked — use Export CSV instead.");
          }
        }}
      >
        Copy CSV
      </Button>
    </div>
  );
}
