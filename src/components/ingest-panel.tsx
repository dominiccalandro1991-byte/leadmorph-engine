import { useCallback, useRef, useState } from "react";
import { FileCode2, FileSpreadsheet, Rocket, Upload } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Textarea } from "@/components/ui/textarea";
import type { IngestPreset } from "@/lib/helix-lattice";
import { useMorphStore } from "@/lib/store";
import { cn } from "@/lib/utils";

const MAX_UPLOAD_BYTES = 2 * 1024 * 1024;

export function IngestPanel() {
  const ingestInput = useMorphStore((s) => s.ingestInput);
  const loadSample = useMorphStore((s) => s.loadSample);
  const loadProductHuntPreset = useMorphStore((s) => s.loadProductHuntPreset);
  const sourceName = useMorphStore((s) => s.sourceName);
  const preset = useMorphStore((s) => s.preset);
  const leadCount = useMorphStore((s) => s.leads.length);
  const error = useMorphStore((s) => s.error);
  const setError = useMorphStore((s) => s.setError);
  const inputRef = useRef<HTMLInputElement>(null);
  const [drag, setDrag] = useState(false);
  const [pasteOpen, setPasteOpen] = useState(false);
  const [pasteText, setPasteText] = useState("");
  const [pastePreset, setPastePreset] = useState<IngestPreset>("product_hunt");

  const onFile = useCallback(
    async (file: File) => {
      if (file.size > MAX_UPLOAD_BYTES) {
        setError("Upload exceeds the 2 MB limit. Split the file into smaller batches.");
        return;
      }
      const text = await file.text();
      ingestInput(text, file.name);
    },
    [ingestInput, setError],
  );

  return (
    <Card className="overflow-hidden">
      <div
        className={cn(
          "lattice-grid border-b border-border px-5 py-6",
          drag && "bg-surface-2",
        )}
        onDragOver={(e) => {
          e.preventDefault();
          setDrag(true);
        }}
        onDragLeave={() => setDrag(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDrag(false);
          const file = e.dataTransfer.files[0];
          if (file) void onFile(file);
        }}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-[11px] tracking-widest text-muted uppercase">Ingest</p>
          <Badge variant="outline">
            {preset === "product_hunt" ? "Product Hunt / Maker Preset" : "Standard B2B CSV"}
          </Badge>
        </div>
        <h2 className="mt-1 font-display text-2xl">Drop a roster or launch feed</h2>
        <p className="mt-2 max-w-xl text-sm text-muted">
          Upload CSV or JSON with standard CRM fields or Product Hunt maker fields (
          <code className="font-mono text-xs text-fg">maker_name</code>,{" "}
          <code className="font-mono text-xs text-fg">company_domain</code>,{" "}
          <code className="font-mono text-xs text-fg">x_url</code>,{" "}
          <code className="font-mono text-xs text-fg">linkedin_url</code>,{" "}
          <code className="font-mono text-xs text-fg">votes</code>,{" "}
          <code className="font-mono text-xs text-fg">topic</code>).
        </p>

        <div className="mt-4 flex flex-wrap gap-2">
          <Button type="button" onClick={() => inputRef.current?.click()}>
            <Upload />
            Upload CSV / JSON
          </Button>
          <Button type="button" variant="outline" onClick={loadProductHuntPreset}>
            <Rocket />
            Product Hunt / Maker Preset
          </Button>
          <Button type="button" variant="outline" onClick={loadSample}>
            <FileSpreadsheet />
            B2B Sample
          </Button>
          <Button
            type="button"
            variant="ghost"
            onClick={() => setPasteOpen((v) => !v)}
            aria-expanded={pasteOpen}
          >
            <FileCode2 />
            {pasteOpen ? "Close paste" : "Paste CSV / JSON"}
          </Button>
          <input
            ref={inputRef}
            type="file"
            accept=".csv,text/csv,.json,application/json"
            className="sr-only"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) void onFile(file);
              e.target.value = "";
            }}
          />
        </div>

        {pasteOpen && (
          <div className="mt-4 flex flex-col gap-3 rounded-lg border border-border bg-bg p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-medium text-fg">Paste raw CSV or JSON array</span>
              <div className="flex gap-1.5">
                <button
                  type="button"
                  onClick={() => setPastePreset("product_hunt")}
                  className={cn(
                    "min-h-11 rounded-md border px-3 text-xs",
                    pastePreset === "product_hunt"
                      ? "border-accent bg-accent text-accent-fg font-medium"
                      : "border-border text-muted hover:text-fg",
                  )}
                >
                  Product Hunt Preset
                </button>
                <button
                  type="button"
                  onClick={() => setPastePreset("standard")}
                  className={cn(
                    "min-h-11 rounded-md border px-3 text-xs",
                    pastePreset === "standard"
                      ? "border-accent bg-accent text-accent-fg font-medium"
                      : "border-border text-muted hover:text-fg",
                  )}
                >
                  Standard B2B
                </button>
              </div>
            </div>
            <Textarea
              rows={5}
              value={pasteText}
              onChange={(e) => setPasteText(e.target.value)}
              placeholder='[{"maker_name":"Maya Lin","company_domain":"vectordesk.ai","x_url":"https://x.com/mayalin","linkedin_url":"https://linkedin.com/in/mayalin","votes":540,"topic":"AI"}]'
              className="font-mono text-xs"
            />
            <div className="flex flex-wrap justify-end gap-2">
              <Button
                type="button"
                variant="default"
                disabled={!pasteText.trim()}
                onClick={() => {
                  if (new TextEncoder().encode(pasteText).byteLength > MAX_UPLOAD_BYTES) {
                    setError("Pasted data exceeds the 2 MB limit. Split it into smaller batches.");
                    return;
                  }
                  const ext = pasteText.trim().startsWith("[") || pasteText.trim().startsWith("{") ? "json" : "csv";
                  ingestInput(pasteText, `pasted-${pastePreset}.${ext}`, pastePreset);
                  setPasteOpen(false);
                }}
              >
                Import & Score Locally
              </Button>
            </div>
          </div>
        )}

        {error && <p className="mt-3 text-sm text-danger">{error}</p>}
      </div>
      <CardContent className="flex flex-wrap items-center justify-between gap-3 pt-4">
        <div>
          <p className="font-mono text-xs text-muted">{sourceName}</p>
          <p className="mt-0.5 text-sm">
            <span className="font-mono tabular-nums">{leadCount}</span> unique high-fit leads on the
            lattice
          </p>
        </div>
      </CardContent>
    </Card>
  );
}
