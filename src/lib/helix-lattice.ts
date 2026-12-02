/**
 * Helix Lattice — LeadMorph's proprietary 6-axis scoring + canonicalize engine.
 *
 * Ingests raw CSV or JSON rows, maps headers across a synonym graph (including
 * Product Hunt / Maker Launch fields), emits a 6-axis SignalVector and MorphScore
 * per lead. Framework-agnostic.
 */

export const CHANNELS = ["email", "linkedin", "call", "sms"] as const;
export type Channel = (typeof CHANNELS)[number];

export type IngestPreset = "standard" | "product_hunt";

export type CompanyTier = "seed" | "growth" | "enterprise" | "unknown";
export type Persona =
  | "Budget Holder"
  | "Champion"
  | "Operator"
  | "Technical Evaluator"
  | "Peer"
  | "Unknown";

export type LeadAtom = {
  id: string;
  raw: Record<string, string>;
  firstName: string;
  lastName: string;
  fullName: string;
  title: string;
  company: string;
  email: string;
  phone: string;
  linkedin: string;
  domain: string;
  industry: string;
  notes: string;
  location: string;
  xUrl: string;
  votes: number;
  topic: string;
};

export type SignalVector = {
  seniority: number;
  completeness: number;
  reachability: number;
  companyGravity: number;
  channelFitness: Record<Channel, number>;
  morphScore: number;
  persona: Persona;
  inferredPain: string;
  companyTier: CompanyTier;
  hookSeed: string;
};

export type LatticeRow = {
  atom: LeadAtom;
  signals: SignalVector;
};

type CanonicalField =
  | "firstName"
  | "lastName"
  | "fullName"
  | "title"
  | "company"
  | "email"
  | "phone"
  | "linkedin"
  | "domain"
  | "industry"
  | "notes"
  | "location"
  | "xUrl"
  | "votes"
  | "topic";

const HEADER_GRAPH: Record<CanonicalField, string[]> = {
  firstName: ["first", "firstname", "first name", "given", "given name"],
  lastName: ["last", "lastname", "last name", "surname", "family"],
  fullName: [
    "maker name",
    "maker_name",
    "maker",
    "hunter",
    "name",
    "full name",
    "fullname",
    "contact",
    "lead",
    "contact name",
  ],
  title: ["title", "job title", "role", "position", "job", "designation"],
  company: [
    "company",
    "product",
    "product name",
    "account",
    "organization",
    "org",
    "employer",
    "firm",
  ],
  email: ["email", "e-mail", "work email", "mail", "email address", "maker email"],
  phone: ["phone", "mobile", "cell", "telephone", "tel", "phone number"],
  linkedin: ["linkedin url", "linkedin_url", "linkedin", "li", "linkedin profile"],
  domain: [
    "company domain",
    "company_domain",
    "domain",
    "website",
    "product url",
    "launch url",
    "homepage",
    "site",
    "web",
  ],
  industry: ["industry", "vertical", "sector", "market"],
  notes: ["notes", "note", "comment", "comments", "context", "research", "tagline", "description"],
  location: ["location", "city", "region", "geo", "hq", "country"],
  xUrl: ["x url", "x_url", "twitter url", "twitter_url", "x handle", "twitter", "x"],
  votes: ["votes", "upvotes", "vote count", "vote_count", "points", "karma"],
  topic: ["topic", "topics", "category", "categories"],
};

const SENIORITY_WEIGHTS: Array<{ re: RegExp; w: number }> = [
  { re: /\b(intern|assistant|coordinator|associate)\b/i, w: 0.18 },
  { re: /\b(specialist|analyst|representative|rep|sdr|bdr)\b/i, w: 0.32 },
  { re: /\b(manager|lead|ae|account executive)\b/i, w: 0.52 },
  { re: /\b(senior|sr\.?|principal|staff)\b/i, w: 0.62 },
  { re: /\b(head|director|dir\.?)\b/i, w: 0.78 },
  { re: /\b(vp|vice president|svp|evp)\b/i, w: 0.88 },
  { re: /\b(chief|c[xo]o|founder|co-founder|maker|owner|partner|president)\b/i, w: 0.96 },
];

const TIER_MARKERS: Array<{ re: RegExp; tier: CompanyTier }> = [
  { re: /\b(inc|corp|corporation|group|holdings|international|global|plc|ag)\b/i, tier: "enterprise" },
  { re: /\b(labs|studio|collective|ventures|capital)\b/i, tier: "growth" },
  { re: /\b(llc|ltd|gmbh|startup|co\.?)\b/i, tier: "seed" },
];

const PAIN_BY_INDUSTRY: Record<string, string> = {
  saas: "Pipeline coverage is thin and SDRs spend cycles on generic sequences.",
  fintech: "Trust and compliance slow every new vendor conversation.",
  healthcare: "Admin burden and fragmented systems stall buying committees.",
  logistics: "Margin leak from manual coordination across carriers and docks.",
  manufacturing: "Downtime and tribal knowledge make change feel expensive.",
  realestate: "Lead response lag kills conversions against faster operators.",
  agency: "Retainer churn from unprovable outbound ROI.",
  devtools: "Developer adoption outpaces enterprise pipeline conversion.",
  ai: "Launch traffic spikes fade quickly without structured outbound follow-through.",
  default: "Outbound is high-volume and low-signal — personalization does not scale.",
};

function norm(s: string): string {
  return s.toLowerCase().replace(/[_./-]+/g, " ").replace(/\s+/g, " ").trim();
}

/** O(k · s) — map arbitrary CSV/JSON headers onto the LeadAtom lattice. */
export function canonicalizeHeaders(
  headers: string[],
  preset: IngestPreset = "standard",
): Record<string, CanonicalField> {
  const mapped: Record<string, CanonicalField> = {};
  const used = new Set<CanonicalField>();

  // First pass: exact synonym matches (prioritizes specific fields like x_url vs url)
  for (const header of headers) {
    const n = norm(header);
    for (const [field, synonyms] of Object.entries(HEADER_GRAPH) as Array<
      [CanonicalField, string[]]
    >) {
      if (used.has(field)) continue;
      if (synonyms.some((syn) => n === syn)) {
        mapped[header] = field;
        used.add(field);
        break;
      }
    }
  }

  // Second pass: substring fallback for unmapped headers
  for (const header of headers) {
    if (mapped[header]) continue;
    const n = norm(header);
    for (const [field, synonyms] of Object.entries(HEADER_GRAPH) as Array<
      [CanonicalField, string[]]
    >) {
      if (used.has(field)) continue;
      if (
        field !== "xUrl" &&
        synonyms.some((syn) => syn.length >= 3 && (n.includes(syn) || syn.includes(n)))
      ) {
        mapped[header] = field;
        used.add(field);
        break;
      }
    }
  }

  // Product Hunt preset guarantees maker_name / company_domain / x_url / linkedin_url / votes / topic
  if (preset === "product_hunt") {
    for (const header of headers) {
      const n = norm(header);
      if (n === "maker name" && !mapped[header]) mapped[header] = "fullName";
      if (n === "company domain" && !mapped[header]) mapped[header] = "domain";
      if (n === "x url" && !mapped[header]) mapped[header] = "xUrl";
      if (n === "linkedin url" && !mapped[header]) mapped[header] = "linkedin";
      if (n === "votes" && !mapped[header]) mapped[header] = "votes";
      if (n === "topic" && !mapped[header]) mapped[header] = "topic";
    }
  }

  return mapped;
}

function splitName(full: string): { firstName: string; lastName: string } {
  const parts = full.split(/\s+/).filter(Boolean);
  if (parts.length === 0) return { firstName: "", lastName: "" };
  if (parts.length === 1) return { firstName: parts[0] ?? "", lastName: "" };
  return { firstName: parts[0] ?? "", lastName: parts.slice(1).join(" ") };
}

function cleanDomain(explicit: string): string {
  return explicit
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/^www\./, "")
    .replace(/[/?#].*$/, "");
}

function companyFromDomain(domain: string): string {
  if (!domain) return "";
  const root = domain.split(".")[0] ?? "";
  if (!root) return "";
  return root
    .split(/[-_]+/)
    .filter(Boolean)
    .map((p) => p.charAt(0).toUpperCase() + p.slice(1))
    .join(" ");
}

function domainFrom(email: string, explicit: string, company: string): string {
  const cleaned = cleanDomain(explicit);
  if (cleaned) return cleaned;
  const at = email.indexOf("@");
  if (at > 0) return email.slice(at + 1).toLowerCase().trim();
  if (company) return company.toLowerCase().replace(/[^a-z0-9]+/g, "") + ".com";
  return "";
}

function hashId(input: string, index: number): string {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return `lm_${(h >>> 0).toString(16)}_${index}`;
}

function parseVotes(rawVotes: string | undefined): number {
  if (!rawVotes) return 0;
  const n = Number.parseInt(rawVotes.replace(/[^0-9-]/g, ""), 10);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

/** O(k) — project one raw row onto a LeadAtom. */
export function atomizeRow(
  raw: Record<string, string>,
  headerMap: Record<string, CanonicalField>,
  index: number,
  preset: IngestPreset = "standard",
): LeadAtom {
  const projected: Partial<Record<CanonicalField, string>> = {};
  for (const [header, value] of Object.entries(raw)) {
    const field = headerMap[header];
    if (field && value != null) projected[field] = String(value).trim();
  }

  const fullFromParts = [projected.firstName, projected.lastName].filter(Boolean).join(" ");
  const fullName = projected.fullName || fullFromParts || `Lead ${index + 1}`;
  const parts = splitName(fullName);
  const email = (projected.email ?? "").trim();
  const explicitDomain = projected.domain ?? "";
  const domain = domainFrom(email, explicitDomain, projected.company ?? "");
  const company = (projected.company ?? "").trim() || companyFromDomain(domain);
  const topic = (projected.topic ?? "").trim();
  const votes = parseVotes(projected.votes);
  const xUrl = (projected.xUrl ?? "").trim();
  const industry = (projected.industry ?? "").trim() || topic;

  let title = (projected.title ?? "").trim();
  if (!title && (preset === "product_hunt" || votes > 0 || xUrl) && (votes >= 25 || Boolean(email || xUrl || projected.linkedin))) {
    title = "Maker & Founder";
  }

  let notes = (projected.notes ?? "").trim();
  if ((preset === "product_hunt" || votes > 0 || topic || xUrl) && !notes) {
    const bits: string[] = [];
    if (topic) bits.push(`Topic: ${topic}`);
    if (votes > 0) bits.push(`${votes} Product Hunt votes`);
    if (xUrl) bits.push(`X: ${xUrl}`);
    notes = bits.join(" · ");
  } else if (votes > 0 && notes && !notes.includes("votes")) {
    notes = `${notes} (${votes} votes)`;
  }

  return {
    id: hashId(`${fullName}|${email}|${company}|${domain}`, index),
    raw,
    firstName: projected.firstName || parts.firstName,
    lastName: projected.lastName || parts.lastName,
    fullName,
    title,
    company,
    email,
    phone: (projected.phone ?? "").trim(),
    linkedin: (projected.linkedin ?? "").trim(),
    domain,
    industry,
    notes,
    location: (projected.location ?? "").trim(),
    xUrl,
    votes,
    topic,
  };
}

function seniorityOf(title: string): number {
  let best = 0.28;
  for (const { re, w } of SENIORITY_WEIGHTS) {
    if (re.test(title) && w > best) best = w;
  }
  return best;
}

function personaOf(title: string): Persona {
  if (!title.trim()) return "Unknown";
  if (/\b(chief|c[xo]o|founder|maker|owner|partner|president|vp|vice president)\b/i.test(title)) {
    return "Budget Holder";
  }
  if (/\b(head|director|dir\.?)\b/i.test(title)) return "Champion";
  if (/\b(engineer|architect|developer|devops|security|it |technical)\b/i.test(title)) {
    return "Technical Evaluator";
  }
  if (/\b(sdr|bdr|ae|account executive|sales development)\b/i.test(title)) return "Peer";
  if (/\b(manager|lead|operator)\b/i.test(title)) return "Operator";
  return "Champion";
}

function tierOf(company: string, domain: string, votes = 0): CompanyTier {
  for (const { re, tier } of TIER_MARKERS) {
    if (re.test(company)) return tier;
  }
  if (/\.(gov|edu|mil)$/i.test(domain)) return "enterprise";
  if (votes >= 350) return "growth";
  if (company.length > 18) return "growth";
  return company ? "seed" : "unknown";
}

function industryKey(industry: string): string {
  const n = norm(industry);
  if (/ai|llm|agent|ml|gpt/.test(n)) return "ai";
  if (/dev|api|sdk|infra|open source/.test(n)) return "devtools";
  if (/saas|software|cloud|productivity|b2b/.test(n)) return "saas";
  if (/fin|bank|pay|insur/.test(n)) return "fintech";
  if (/health|med|pharma|clinic/.test(n)) return "healthcare";
  if (/logist|ship|freight|supply/.test(n)) return "logistics";
  if (/manufac|industrial|factory/.test(n)) return "manufacturing";
  if (/real estate|proptech|broker/.test(n)) return "realestate";
  if (/agency|market|creative/.test(n)) return "agency";
  return "default";
}

function painOf(industry: string, persona: Persona): string {
  const base = PAIN_BY_INDUSTRY[industryKey(industry)] ?? PAIN_BY_INDUSTRY.default;
  if (persona === "Budget Holder") return `${base} Leadership needs a measurable lift, not another tool.`;
  if (persona === "Technical Evaluator") return `${base} Integration risk is the silent no.`;
  if (persona === "Peer") return `${base} Reps need sequences that do not sound templated.`;
  return base ?? "Outbound is high-volume and low-signal.";
}

function hookSeed(atom: LeadAtom, persona: Persona): string {
  const company = atom.company || atom.domain || "their team";
  if (atom.votes > 0) {
    const topicLabel = atom.topic ? ` in ${atom.topic}` : "";
    return `Congratulate ${company} on ${atom.votes} launch votes${topicLabel} and convert launch momentum into pipeline`;
  }
  if (atom.notes) return `Open on: ${atom.notes.slice(0, 90)}`;
  if (persona === "Budget Holder") return `Open on pipeline efficiency at ${company}`;
  if (persona === "Technical Evaluator") return `Open on implementation surface at ${company}`;
  if (atom.industry) return `Open on ${atom.industry} outbound coverage`;
  return `Open on a specific ${atom.title || "role"} outcome`;
}

function clamp01(n: number): number {
  return Math.max(0, Math.min(1, n));
}

/** O(1) relative to roster — extract the 6-axis vector for one atom. */
export function extractSignals(atom: LeadAtom): SignalVector {
  const filled = [
    atom.fullName,
    atom.title,
    atom.company,
    atom.email,
    atom.phone,
    atom.linkedin || atom.xUrl,
    atom.industry || atom.topic,
    atom.notes || atom.domain,
  ].filter((v) => v.trim().length > 0).length;
  const completeness = filled / 8;
  const seniority = seniorityOf(atom.title);
  const persona = personaOf(atom.title);
  const companyTier = tierOf(atom.company, atom.domain, atom.votes);
  const channelFitness: Record<Channel, number> = {
    email: atom.email.includes("@") ? 0.92 : atom.domain ? 0.42 : 0.14,
    linkedin: atom.linkedin ? 0.88 : atom.xUrl ? 0.72 : atom.title ? 0.48 : 0.18,
    call: atom.phone ? 0.88 : 0.12,
    sms: atom.phone ? 0.7 : 0.08,
  };
  const reachability =
    0.4 * channelFitness.email +
    0.3 * channelFitness.linkedin +
    0.2 * channelFitness.call +
    0.1 * channelFitness.sms;
  const gravityMap: Record<CompanyTier, number> = {
    enterprise: 0.92,
    growth: 0.72,
    seed: 0.5,
    unknown: 0.25,
  };
  const voteBoost = atom.votes > 0 ? Math.min(0.22, Math.log10(atom.votes + 1) * 0.075) : 0;
  const companyGravity = clamp01(gravityMap[companyTier] + voteBoost);
  const morphScore = Math.round(
    100 *
      clamp01(
        0.34 * seniority +
          0.22 * completeness +
          0.2 * reachability +
          0.16 * companyGravity +
          0.08 * Math.max(...Object.values(channelFitness)),
      ),
  );
  return {
    seniority,
    completeness,
    reachability,
    companyGravity,
    channelFitness,
    morphScore,
    persona,
    inferredPain: painOf(atom.industry || atom.topic, persona),
    companyTier,
    hookSeed: hookSeed(atom, persona),
  };
}

/** O(n log n) — rank by MorphScore desc, stable on id. */
export function rankLattice(rows: LatticeRow[]): LatticeRow[] {
  return [...rows].sort((a, b) => {
    const d = b.signals.morphScore - a.signals.morphScore;
    return d !== 0 ? d : a.atom.id.localeCompare(b.atom.id);
  });
}

/** O(n · k) — full CSV/JSON → ranked lattice. */
export function compileRoster(
  rows: Record<string, string>[],
  preset: IngestPreset = "standard",
): LatticeRow[] {
  if (rows.length === 0) return [];
  const headerSet = new Set<string>();
  for (const r of rows) {
    for (const k of Object.keys(r)) headerSet.add(k);
  }
  const headers = [...headerSet];
  const headerMap = canonicalizeHeaders(headers, preset);
  const lattice = rows.map((raw, index) => {
    const atom = atomizeRow(raw, headerMap, index, preset);
    return { atom, signals: extractSignals(atom) };
  });
  return rankLattice(lattice);
}

export const CREDIT = {
  starting: 120,
  enrich: 1,
  copyPerChannel: 2,
  grant: 40,
  maxLeads: 10,
  maxChannels: 4,
  defaultMinMorphScore: 45,
} as const;

export type CreditPackId = "starter" | "growth" | "scale";

export type CreditPack = {
  id: CreditPackId;
  name: string;
  credits: number;
  priceCents: number;
  priceLabel: string;
  perCreditLabel: string;
  description: string;
  highlight?: boolean;
};

export const CREDIT_PACKS: Record<CreditPackId, CreditPack> = {
  starter: {
    id: "starter",
    name: "Starter",
    credits: 500,
    priceCents: 1900,
    priceLabel: "$19",
    perCreditLabel: "$0.038 / cr",
    description: "Ideal for targeted founder & Product Hunt launch sprints.",
  },
  growth: {
    id: "growth",
    name: "Growth",
    credits: 2000,
    priceCents: 5900,
    priceLabel: "$59",
    perCreditLabel: "$0.0295 / cr",
    description: "Built for multi-channel outbound pods with local dedup active.",
    highlight: true,
  },
  scale: {
    id: "scale",
    name: "Scale",
    credits: 10000,
    priceCents: 19900,
    priceLabel: "$199",
    perCreditLabel: "$0.0199 / cr",
    description: "High-volume agency & RevOps capacity with zero credit shrinkage.",
  },
};

/** O(1) — credits required for a morph batch. */
export function creditCost(leadCount: number, channelCount: number): number {
  if (leadCount <= 0 || channelCount <= 0) return 0;
  return leadCount * (CREDIT.enrich + CREDIT.copyPerChannel * channelCount);
}

export function bestChannels(fitness: Record<Channel, number>, n = 2): Channel[] {
  return CHANNELS.slice()
    .sort((a, b) => fitness[b] - fitness[a])
    .slice(0, n);
}
