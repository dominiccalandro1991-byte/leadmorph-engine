import { creditCost, type Channel, type LatticeRow, type LeadAtom } from "./helix-lattice";

const LEGAL_SUFFIX_RE =
  /\b(incorporated|inc|llc|ltd|limited|corp|corporation|co|company|gmbh|plc|ag|sarl|sas|bv|pty)\b\.?/gi;

const FREE_EMAIL_DOMAINS = new Set([
  "gmail.com",
  "googlemail.com",
  "yahoo.com",
  "outlook.com",
  "hotmail.com",
  "icloud.com",
  "me.com",
  "proton.me",
  "protonmail.com",
  "aol.com",
]);

export type FilteredLead = {
  row: LatticeRow;
  kind: "duplicate" | "low_fit";
  reason: string;
  similarity?: number;
  matchedLeadId?: string;
  matchedLeadName?: string;
};

export type DedupStats = {
  total: number;
  kept: number;
  duplicates: number;
  lowFit: number;
  creditsSaved: number;
  channelsAssumed: number;
};

export type DedupGateResult = {
  kept: LatticeRow[];
  filtered: FilteredLead[];
  stats: DedupStats;
};

export function canonicalEmail(email: string): string {
  const trimmed = email.trim().toLowerCase();
  const at = trimmed.indexOf("@");
  if (at <= 0 || at === trimmed.length - 1) return "";
  const local = trimmed.slice(0, at).replace(/\+.*$/, "");
  const domain = trimmed.slice(at + 1);
  if (!domain.includes(".")) return "";
  return `${local}@${domain}`;
}

export function canonicalDomain(domain: string, email = ""): string {
  const raw = domain.trim().toLowerCase();
  const cleaned = raw
    .replace(/^https?:\/\//, "")
    .replace(/^www\./, "")
    .replace(/[/?#:].*$/, "");
  if (cleaned && cleaned.includes(".")) return cleaned;
  const ce = canonicalEmail(email);
  if (!ce) return "";
  const emailDomain = ce.split("@")[1] ?? "";
  return FREE_EMAIL_DOMAINS.has(emailDomain) ? "" : emailDomain;
}

export function canonicalCompany(company: string): string {
  return company
    .toLowerCase()
    .replace(LEGAL_SUFFIX_RE, " ")
    .replace(/[^a-z0-9\s]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function canonicalName(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9\s]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function canonicalHandle(urlOrHandle: string): string {
  const trimmed = urlOrHandle.trim().toLowerCase();
  if (!trimmed) return "";
  const cleaned = trimmed
    .replace(/^https?:\/\//, "")
    .replace(/^www\./, "")
    .replace(/^(linkedin\.com\/in|x\.com|twitter\.com)\//, "")
    .replace(/^@/, "")
    .replace(/[/?#].*$/, "");
  return cleaned.replace(/[^a-z0-9_-]/g, "");
}

export function buildCanonicalKey(atom: Pick<LeadAtom, "email" | "fullName" | "domain" | "company" | "linkedin" | "xUrl">): string {
  const ce = canonicalEmail(atom.email);
  if (ce) return `email:${ce}`;
  const li = canonicalHandle(atom.linkedin);
  const xu = canonicalHandle(atom.xUrl);
  const name = canonicalName(atom.fullName);
  const dom = canonicalDomain(atom.domain, atom.email);
  const comp = canonicalCompany(atom.company);
  if (name && (dom || comp)) return `person:${name}|${dom || comp}`;
  if (li) return `li:${li}`;
  if (xu) return `x:${xu}`;
  return `raw:${name}|${comp}|${dom}`;
}

function tokenizeComposite(atom: LeadAtom): string[] {
  const name = canonicalName(atom.fullName);
  const company = canonicalCompany(atom.company);
  const domain = canonicalDomain(atom.domain, atom.email).replace(/\.[a-z]{2,}$/, "");
  const parts = [name, company, domain].filter(Boolean).join(" ");
  const words = parts.split(/\s+/).filter((w) => w.length >= 2);
  const trigrams: string[] = [];
  const compact = `${name} ${company || domain}`.replace(/\s+/g, "_");
  for (let i = 0; i <= compact.length - 3; i++) {
    trigrams.push(`3g:${compact.slice(i, i + 3)}`);
  }
  // Weight word tokens higher (repeat once) alongside char 3-grams for typo resilience.
  return [...words, ...words, ...trigrams];
}

type TfIdfVector = {
  weights: Map<string, number>;
  norm: number;
};

function buildTfIdfVectors(rows: LatticeRow[]): Map<string, TfIdfVector> {
  const docs = new Map<string, string[]>();
  const df = new Map<string, number>();

  for (const row of rows) {
    const tokens = tokenizeComposite(row.atom);
    docs.set(row.atom.id, tokens);
    const seen = new Set(tokens);
    for (const tok of seen) {
      df.set(tok, (df.get(tok) ?? 0) + 1);
    }
  }

  const N = Math.max(1, rows.length);
  const vectors = new Map<string, TfIdfVector>();

  for (const [id, tokens] of docs.entries()) {
    const tf = new Map<string, number>();
    for (const tok of tokens) {
      tf.set(tok, (tf.get(tok) ?? 0) + 1);
    }
    const weights = new Map<string, number>();
    let sqSum = 0;
    const len = Math.max(1, tokens.length);
    for (const [tok, count] of tf.entries()) {
      const idf = Math.log((N + 1) / ((df.get(tok) ?? 0) + 1)) + 1;
      const w = (count / len) * idf;
      weights.set(tok, w);
      sqSum += w * w;
    }
    vectors.set(id, { weights, norm: Math.sqrt(sqSum) || 1 });
  }

  return vectors;
}

export function cosineSimilarity(a: TfIdfVector, b: TfIdfVector): number {
  let dot = 0;
  const [smaller, larger] =
    a.weights.size <= b.weights.size ? [a.weights, b.weights] : [b.weights, a.weights];
  for (const [tok, wa] of smaller.entries()) {
    const wb = larger.get(tok);
    if (wb) dot += wa * wb;
  }
  return dot / (a.norm * b.norm);
}

export function isReachable(row: LatticeRow): boolean {
  const { atom } = row;
  return (
    Boolean(canonicalEmail(atom.email)) ||
    Boolean(atom.linkedin.trim()) ||
    Boolean(atom.xUrl.trim()) ||
    Boolean(atom.phone.trim())
  );
}

/**
 * Local Pre-LLM Deduplication & Helix Lattice Fit Gate.
 *
 * Complexity:
 * - Canonical hash lookups: O(n)
 * - TF-IDF vector construction: O(n * t)
 * - Fuzzy cosine comparison against kept set: O(k^2 * t) bounded per batch
 */
export function runLocalDedupAndFitGate(
  rows: LatticeRow[],
  options: {
    minMorphScore?: number;
    channels?: Channel[];
    similarityThreshold?: number;
  } = {},
): DedupGateResult {
  const minMorphScore = options.minMorphScore ?? 45;
  const channels = options.channels ?? ["email", "linkedin"];
  const similarityThreshold = options.similarityThreshold ?? 0.84;

  // Sort highest MorphScore first so we always preserve the strongest / richest copy of a lead.
  const ordered = [...rows].sort((a, b) => {
    const d = b.signals.morphScore - a.signals.morphScore;
    if (d !== 0) return d;
    const c = b.signals.completeness - a.signals.completeness;
    if (c !== 0) return c;
    return a.atom.id.localeCompare(b.atom.id);
  });

  const vectors = buildTfIdfVectors(ordered);

  const seenEmail = new Map<string, LatticeRow>();
  const seenPersonDomain = new Map<string, LatticeRow>();
  const seenLinkedin = new Map<string, LatticeRow>();
  const seenX = new Map<string, LatticeRow>();

  const kept: LatticeRow[] = [];
  const filtered: FilteredLead[] = [];

  for (const row of ordered) {
    const { atom, signals } = row;
    const ce = canonicalEmail(atom.email);
    const cd = canonicalDomain(atom.domain, atom.email);
    const cc = canonicalCompany(atom.company);
    const cn = canonicalName(atom.fullName);
    const li = canonicalHandle(atom.linkedin);
    const xu = canonicalHandle(atom.xUrl);

    let duplicateOf: { match: LatticeRow; reason: string; similarity?: number } | null = null;

    if (ce && seenEmail.has(ce)) {
      const match = seenEmail.get(ce)!;
      duplicateOf = {
        match,
        reason: `Exact email duplicate of ${match.atom.fullName}`,
        similarity: 1,
      };
    } else if (li && seenLinkedin.has(li)) {
      const match = seenLinkedin.get(li)!;
      duplicateOf = {
        match,
        reason: `Duplicate LinkedIn profile (${match.atom.fullName})`,
        similarity: 1,
      };
    } else if (xu && seenX.has(xu)) {
      const match = seenX.get(xu)!;
      duplicateOf = {
        match,
        reason: `Duplicate X handle (${match.atom.fullName})`,
        similarity: 1,
      };
    } else if (cn && (cd || cc)) {
      const pdKey = `${cn}|${cd || cc}`;
      if (seenPersonDomain.has(pdKey)) {
        const match = seenPersonDomain.get(pdKey)!;
        duplicateOf = {
          match,
          reason: `Canonical name + ${cd ? "domain" : "company"} match (${match.atom.fullName})`,
          similarity: 0.98,
        };
      }
    }

    if (!duplicateOf && kept.length > 0) {
      const vec = vectors.get(atom.id);
      if (vec) {
        for (const existing of kept) {
          const existingVec = vectors.get(existing.atom.id);
          if (!existingVec) continue;
          const sim = cosineSimilarity(vec, existingVec);
          const existingDomain = canonicalDomain(existing.atom.domain, existing.atom.email);
          const sameOrg = Boolean(cd && existingDomain && cd === existingDomain);
          const threshold = sameOrg ? 0.76 : similarityThreshold;
          if (sim >= threshold) {
            duplicateOf = {
              match: existing,
              reason: `TF-IDF fuzzy duplicate of ${existing.atom.fullName} (${Math.round(sim * 100)}% match)`,
              similarity: sim,
            };
            break;
          }
        }
      }
    }

    if (duplicateOf) {
      filtered.push({
        row,
        kind: "duplicate",
        reason: duplicateOf.reason,
        similarity: duplicateOf.similarity,
        matchedLeadId: duplicateOf.match.atom.id,
        matchedLeadName: duplicateOf.match.atom.fullName,
      });
      continue;
    }

    // Check Helix Lattice 6-axis threshold & reachability gate AFTER dedup
    if (signals.morphScore < minMorphScore || !isReachable(row)) {
      const reason =
        signals.morphScore < minMorphScore
          ? `MorphScore ${signals.morphScore} below ${minMorphScore} fit gate`
          : "No reachable channel (missing email, phone, LinkedIn, or X)";
      filtered.push({
        row,
        kind: "low_fit",
        reason,
      });
      continue;
    }

    // Register into canonical lookup tables and keep
    if (ce) seenEmail.set(ce, row);
    if (li) seenLinkedin.set(li, row);
    if (xu) seenX.set(xu, row);
    if (cn && (cd || cc)) seenPersonDomain.set(`${cn}|${cd || cc}`, row);
    kept.push(row);
  }

  const duplicates = filtered.filter((f) => f.kind === "duplicate").length;
  const lowFit = filtered.filter((f) => f.kind === "low_fit").length;
  const channelCount = Math.max(1, channels.length);
  const creditsSaved = filtered.length * creditCost(1, channelCount);

  return {
    kept,
    filtered,
    stats: {
      total: rows.length,
      kept: kept.length,
      duplicates,
      lowFit,
      creditsSaved,
      channelsAssumed: channelCount,
    },
  };
}
