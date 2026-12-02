import test from "node:test";
import assert from "node:assert/strict";
import { compileRoster } from "./helix-lattice";
import { PRODUCT_HUNT_SAMPLE_JSON, parseLeadsInput } from "./presets";

test("parseLeadsInput parses Product Hunt JSON and maps maker fields into Helix Lattice", () => {
  const parsed = parseLeadsInput(PRODUCT_HUNT_SAMPLE_JSON, "makers.json", "product_hunt");
  assert.equal(parsed.format, "json");
  assert.equal(parsed.preset, "product_hunt");
  assert.equal(parsed.rows.length, 7);

  const roster = compileRoster(parsed.rows, parsed.preset);
  const maya = roster.find((r) => r.atom.fullName === "Maya Lin" && r.atom.linkedin);
  assert.ok(maya);
  assert.equal(maya.atom.domain, "vectordesk.ai");
  assert.equal(maya.atom.xUrl, "https://x.com/mayalin_ai");
  assert.equal(maya.atom.votes, 642);
  assert.equal(maya.atom.topic, "AI Sales Ops");
  assert.ok(maya.signals.morphScore >= 75);
});

test("parseLeadsInput parses Product Hunt CSV with maker_name, company_domain, x_url, linkedin_url, votes, topic", () => {
  const csv = `maker_name,company_domain,x_url,linkedin_url,votes,topic
Nadia Kouri,pulseops.co,https://x.com/nadiak,https://linkedin.com/in/nadiak,520,SaaS`;
  const parsed = parseLeadsInput(csv, "ph.csv");
  assert.equal(parsed.format, "csv");
  assert.equal(parsed.preset, "product_hunt");
  const roster = compileRoster(parsed.rows, parsed.preset);
  assert.equal(roster.length, 1);
  assert.equal(roster[0]?.atom.fullName, "Nadia Kouri");
  assert.equal(roster[0]?.atom.domain, "pulseops.co");
  assert.equal(roster[0]?.atom.votes, 520);
  assert.equal(roster[0]?.atom.topic, "SaaS");
});
