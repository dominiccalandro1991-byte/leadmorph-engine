import test from "node:test";
import assert from "node:assert/strict";
import { compileRoster } from "./helix-lattice";
import {
  buildCanonicalKey,
  canonicalCompany,
  canonicalDomain,
  canonicalEmail,
  runLocalDedupAndFitGate,
} from "./dedup-gate";
import { PRODUCT_HUNT_SAMPLE_JSON, parseLeadsInput } from "./presets";

test("canonicalization normalizes email aliases, domains, and legal suffixes", () => {
  assert.equal(canonicalEmail("Amina.Okonkwo+crm@Northline.IO "), "amina.okonkwo@northline.io");
  assert.equal(canonicalDomain("https://www.Northline.io/about?ref=ph", ""), "northline.io");
  assert.equal(canonicalDomain("", "founder@gmail.com"), "");
  assert.equal(canonicalCompany("Northline Cloud, Inc."), "northline cloud");
});

test("buildCanonicalKey deduplicates same person across email alias and domain", () => {
  const k1 = buildCanonicalKey({
    email: "maya+ph@vectordesk.ai",
    fullName: "Maya Lin",
    domain: "vectordesk.ai",
    company: "VectorDesk",
    linkedin: "",
    xUrl: "",
  });
  const k2 = buildCanonicalKey({
    email: "maya@vectordesk.ai",
    fullName: "Maya Lin",
    domain: "https://vectordesk.ai",
    company: "VectorDesk Inc",
    linkedin: "",
    xUrl: "",
  });
  assert.equal(k1, k2);
});

test("runLocalDedupAndFitGate filters exact + TF-IDF fuzzy duplicates and low-fit leads", () => {
  const parsed = parseLeadsInput(PRODUCT_HUNT_SAMPLE_JSON, "ph.json", "product_hunt");
  const lattice = compileRoster(parsed.rows, parsed.preset);
  const res = runLocalDedupAndFitGate(lattice, {
    minMorphScore: 45,
    channels: ["email", "linkedin"],
  });

  // 7 rows total:
  // - Maya Lin duplicate (email+alias / xUrl) -> filtered duplicate
  // - Devon Brook vs Devon Brooks (fuzzy/LI/X duplicate) -> filtered duplicate
  // - Anonymous Hunter (low votes, no contact info) -> filtered low_fit
  assert.equal(res.stats.total, 7);
  assert.equal(res.stats.duplicates, 2);
  assert.equal(res.stats.lowFit, 1);
  assert.equal(res.stats.kept, 4);
  // Each filtered lead saves 1 + 2*2 = 5 credits
  assert.equal(res.stats.creditsSaved, 3 * 5);

  const keptNames = res.kept.map((r) => r.atom.fullName);
  assert.ok(keptNames.includes("Maya Lin"));
  assert.ok(keptNames.includes("Devon Brooks"));
  assert.ok(keptNames.includes("Sora Takahashi"));
  assert.ok(keptNames.includes("Liam Patel"));
});

test("runLocalDedupAndFitGate catches fuzzy name typo at same domain without shared handles", () => {
  const rows = compileRoster([
    {
      name: "Jonathan Whitaker",
      title: "Chief Technology Officer",
      company: "Freightfold Corp",
      domain: "freightfold.com",
      email: "j.whitaker@freightfold.com",
    },
    {
      name: "Jonathon Whitaker",
      title: "CTO",
      company: "Freightfold",
      domain: "freightfold.com",
      email: "",
      phone: "+1-312-555-0117",
    },
  ]);
  const res = runLocalDedupAndFitGate(rows, { minMorphScore: 40, channels: ["email"] });
  assert.equal(res.stats.duplicates, 1);
  assert.equal(res.stats.kept, 1);
  assert.equal(res.stats.creditsSaved, 3);
});
