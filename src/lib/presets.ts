import { parseCsv } from "./csv";
import type { IngestPreset } from "./helix-lattice";

export const PRODUCT_HUNT_SAMPLE_JSON = JSON.stringify(
  [
    {
      maker_name: "Maya Lin",
      company_domain: "https://vectordesk.ai",
      x_url: "https://x.com/mayalin_ai",
      linkedin_url: "https://linkedin.com/in/mayalin",
      email: "maya@vectordesk.ai",
      votes: 642,
      topic: "AI Sales Ops",
    },
    {
      maker_name: "Maya Lin",
      company_domain: "vectordesk.ai",
      x_url: "https://x.com/mayalin_ai",
      linkedin_url: "",
      email: "maya+ph@vectordesk.ai",
      votes: 610,
      topic: "AI Sales Ops",
    },
    {
      maker_name: "Devon Brooks",
      company_domain: "traceflow.dev",
      x_url: "https://x.com/devonbrooks",
      linkedin_url: "https://linkedin.com/in/devonbrooks",
      email: "devon@traceflow.dev",
      votes: 488,
      topic: "Developer Tools",
    },
    {
      maker_name: "Devon Brook",
      company_domain: "www.traceflow.dev",
      x_url: "https://x.com/devonbrooks",
      linkedin_url: "https://linkedin.com/in/devonbrooks",
      email: "",
      votes: 450,
      topic: "Developer Tools",
    },
    {
      maker_name: "Sora Takahashi",
      company_domain: "ledgerpulse.io",
      x_url: "https://x.com/sorabuilds",
      linkedin_url: "https://linkedin.com/in/soratakahashi",
      email: "sora@ledgerpulse.io",
      votes: 315,
      topic: "Fintech",
    },
    {
      maker_name: "Liam Patel",
      company_domain: "shipgrid.co",
      x_url: "https://x.com/liampatel",
      linkedin_url: "https://linkedin.com/in/liampatel",
      email: "liam@shipgrid.co",
      votes: 274,
      topic: "Logistics SaaS",
    },
    {
      maker_name: "Anonymous Hunter",
      company_domain: "",
      x_url: "",
      linkedin_url: "",
      email: "",
      votes: 12,
      topic: "Misc",
    },
  ],
  null,
  2,
);

export const PRODUCT_HUNT_SAMPLE_FILENAME = "product-hunt-makers.json";

export const STANDARD_SAMPLE_CSV = `name,title,company,email,phone,linkedin,industry,location,notes
Amina Okonkwo,VP Revenue Operations,Northline Cloud,amina.okonkwo@northline.io,+1-415-555-0142,linkedin.com/in/aminaokonkwo,SaaS,San Francisco,Just opened an AE pod; complained about sequence sameness on a podcast.
Amina Okonkwo,VP RevOps,Northline Cloud Inc.,amina.okonkwo+crm@northline.io,,linkedin.com/in/aminaokonkwo,SaaS,San Francisco,Duplicate CRM export row.
Marcus Hale,Director of Sales,HarborPay,marcus.hale@harborpay.com,+1-646-555-0198,linkedin.com/in/marcushale,Fintech,New York,Evaluating outbound vendors after a missed Q2 number.
Priya Raman,Head of Growth,Kindred Clinics,priya.raman@kindredclinics.com,,linkedin.com/in/priyaraman,Healthcare,Austin,Hiring two SDRs; still sending one-to-many emails.
Jonah Whitaker,CTO,Freightfold,jonah.whitaker@freightfold.com,+1-312-555-0117,linkedin.com/in/jwhitaker,Logistics,Chicago,Built an internal sequencer that reps refuse to use.
Elena Voss,Founder & CEO,Lumenforge,elena@lumenforge.co,+1-206-555-0174,linkedin.com/in/elenavoss,Manufacturing,Seattle,Raised Series A; wants founder-led outbound that does not sound like a founder.
Chris Delgado,Account Executive,Quilt Agency,chris.delgado@quilt.agency,+1-310-555-0129,,Marketing,Los Angeles,Peer motion — already drowning in templates.
Intern Coordinator,,,no-contact-stub,,,,,Low-fit stub without contact details.
`;

const FORBIDDEN_JSON_KEYS = new Set(["__proto__", "constructor", "prototype"]);

function flattenJsonRecord(obj: Record<string, unknown>): Record<string, string> {
  const flat = Object.create(null) as Record<string, string>;
  for (const [k, v] of Object.entries(obj)) {
    if (FORBIDDEN_JSON_KEYS.has(k)) continue;
    if (v === null || v === undefined) {
      flat[k] = "";
    } else if (Array.isArray(v)) {
      flat[k] = v.map((item) => String(item ?? "")).filter(Boolean).join(", ");
    } else if (typeof v === "object") {
      for (const [nk, nv] of Object.entries(v as Record<string, unknown>)) {
        if (FORBIDDEN_JSON_KEYS.has(nk)) continue;
        flat[`${k}_${nk}`] = nv == null ? "" : String(nv);
      }
    } else {
      flat[k] = String(v);
    }
  }
  return flat;
}

export function detectPresetFromHeaders(headers: string[]): IngestPreset {
  const lower = new Set(headers.map((h) => h.toLowerCase().trim()));
  if (
    lower.has("maker_name") ||
    lower.has("company_domain") ||
    lower.has("votes") ||
    lower.has("x_url")
  ) {
    return "product_hunt";
  }
  return "standard";
}

export function parseLeadsInput(
  text: string,
  filename = "",
  explicitPreset?: IngestPreset,
): {
  headers: string[];
  rows: Record<string, string>[];
  preset: IngestPreset;
  format: "csv" | "json";
} {
  const trimmed = text.trim();
  if (!trimmed) {
    return { headers: [], rows: [], preset: explicitPreset ?? "standard", format: "csv" };
  }

  const looksJson =
    filename.toLowerCase().endsWith(".json") ||
    trimmed.startsWith("[") ||
    trimmed.startsWith("{");

  if (looksJson) {
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      let list: unknown[] = [];
      if (Array.isArray(parsed)) {
        list = parsed;
      } else if (parsed && typeof parsed === "object") {
        const rec = parsed as Record<string, unknown>;
        const candidate = rec.leads ?? rec.launches ?? rec.makers ?? rec.items ?? rec.data;
        if (Array.isArray(candidate)) list = candidate;
      }
      const rows = list
        .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object" && !Array.isArray(item)))
        .map(flattenJsonRecord);
      const headerSet = new Set<string>();
      for (const r of rows) {
        for (const k of Object.keys(r)) headerSet.add(k);
      }
      const headers = [...headerSet];
      const preset = explicitPreset ?? detectPresetFromHeaders(headers);
      return { headers, rows, preset, format: "json" };
    } catch {
      // Fall through to CSV parser if invalid JSON
    }
  }

  const { headers, rows } = parseCsv(text);
  const preset = explicitPreset ?? detectPresetFromHeaders(headers);
  return { headers, rows, preset, format: "csv" };
}
