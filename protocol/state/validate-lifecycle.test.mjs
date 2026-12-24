// node:test suite for validate-lifecycle.mjs. Run: node --test protocol/state/
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { validateLifecycle } from "./validate-lifecycle.mjs";

const real = JSON.parse(readFileSync(new URL("./election-lifecycle.json", import.meta.url), "utf8"));
const clone = () => structuredClone(real);
const find = (doc, id) => doc.transitions.find((t) => t.id === id);

test("real lifecycle file passes", () => {
  assert.deepEqual(validateLifecycle(real), []);
});

test("undefined transition target is rejected", () => {
  const d = clone();
  find(d, "L02").to = "CEREMONY_X";
  const errs = validateLifecycle(d);
  assert.ok(errs.some((e) => e.includes("L02") && e.includes("undefined state")), errs.join("\n"));
});

test("undefined transition source is rejected", () => {
  const d = clone();
  find(d, "L08").from = "READYY";
  const errs = validateLifecycle(d);
  assert.ok(errs.some((e) => e.includes("L08")), errs.join("\n"));
});

test("unreachable state not listed in known_unreachable is rejected", () => {
  const d = clone();
  d.states.push({ name: "ORPHAN", terminal: true, source: ["x:1"] });
  const errs = validateLifecycle(d);
  assert.ok(errs.some((e) => e.includes("ORPHAN") && e.includes("unreachable")), errs.join("\n"));
});

test("state listed in known_unreachable but reachable is rejected", () => {
  const d = clone();
  d.known_unreachable.push({ state: "OPEN", finding: "FX", reason: "bogus" });
  const errs = validateLifecycle(d);
  assert.ok(errs.some((e) => e.includes("OPEN") && e.includes("reachable but listed")), errs.join("\n"));
});

test("duplicate (from,event) is rejected", () => {
  const d = clone();
  const dup = structuredClone(find(d, "L10"));
  dup.id = "L10DUP";
  dup.to = "CLOSED";
  d.transitions.push(dup);
  const errs = validateLifecycle(d);
  assert.ok(errs.some((e) => e.includes("duplicate (from,event)")), errs.join("\n"));
});

test("outgoing transition from terminal state is rejected", () => {
  const d = clone();
  d.transitions.push({
    id: "LX", kind: "entry", from: "ARCHIVED", event: "election_open", entry_type: "election_open",
    to: "OPEN", guard: [], code: ["packages/server/src/lifecycle.ts:17"], spec: ["docs/18-bulletin-board-transparency.md:291"], spec_status: "specified",
  });
  const errs = validateLifecycle(d);
  assert.ok(errs.some((e) => e.includes("terminal state ARCHIVED")), errs.join("\n"));
});

test("missing code citation is rejected", () => {
  const d = clone();
  find(d, "L11").code = [];
  const errs = validateLifecycle(d);
  assert.ok(errs.some((e) => e.includes("L11") && e.includes("no code citation")), errs.join("\n"));
});

test("missing spec citation without code-only status is rejected", () => {
  const d = clone();
  const t = find(d, "L11");
  t.spec = [];
  t.spec_status = "specified";
  const errs = validateLifecycle(d);
  assert.ok(errs.some((e) => e.includes("L11") && e.includes("no spec citation")), errs.join("\n"));
});

test("entry type not allowed by entry_type_gates is rejected", () => {
  const d = clone();
  find(d, "L08").entry_type = "ballot";
  const errs = validateLifecycle(d);
  assert.ok(errs.some((e) => e.includes("L08") && e.includes("entry_type_gates")), errs.join("\n"));
});

test("non-terminal dead end is rejected", () => {
  const d = clone();
  d.transitions = d.transitions.filter((t) => !(t.from === "READY"));
  const errs = validateLifecycle(d);
  assert.ok(errs.some((e) => e.includes("READY") && e.includes("dead end")), errs.join("\n"));
});

test("wrong format tag is rejected", () => {
  const d = clone();
  d.format = "qv-election-lifecycle/2";
  assert.ok(validateLifecycle(d).some((e) => e.includes("format")));
});

// item 4: compare against PR #71 lifecycle.ts STEPS (skipped unless QV_PR71_ROOT is set).
import { compareWithStateMachine } from "./validate-lifecycle.mjs";
import { spawnSync } from "node:child_process";
import { mkdtempSync, copyFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, "..", "..");
const PR71 = process.env.QV_PR71_ROOT;
test("lifecycle entries match PR #71 lifecycle.ts STEPS", { skip: !PR71 && "QV_PR71_ROOT unset" }, () => {
  const ts = readFileSync(`${PR71}/packages/server/src/lifecycle.ts`, "utf8");
  assert.deepEqual(compareWithStateMachine(real, ts), []);
});
test("mutant L23 to=CANCELLED is caught by the STEPS comparison", { skip: !PR71 && "QV_PR71_ROOT unset" }, () => {
  const ts = readFileSync(`${PR71}/packages/server/src/lifecycle.ts`, "utf8");
  const d = clone();
  find(d, "L23").to = "CANCELLED";
  assert.ok(compareWithStateMachine(d, ts).length > 0);
});

test("CLI main-module guard runs via relative path and paths containing spaces", () => {
  const rel = spawnSync(process.execPath, ["protocol/state/validate-lifecycle.mjs"], { cwd: REPO, encoding: "utf8" });
  assert.equal(rel.status, 0, rel.stdout + rel.stderr);
  assert.match(rel.stdout, /lifecycle: ok/);

  const dir = mkdtempSync(join(tmpdir(), "qv lifecycle space "));
  try {
    const copy = join(dir, "validate-lifecycle.mjs");
    copyFileSync(join(HERE, "validate-lifecycle.mjs"), copy);
    const json = join(dir, "election-lifecycle.json");
    copyFileSync(join(HERE, "election-lifecycle.json"), json);
    const spaced = spawnSync(process.execPath, [copy, json], { encoding: "utf8" });
    assert.equal(spaced.status, 0, spaced.stdout + spaced.stderr);
    assert.match(spaced.stdout, /lifecycle: ok/);

    const bad = join(dir, "bad.json");
    writeFileSync(bad, JSON.stringify({ ...clone(), format: "qv-election-lifecycle/2" }));
    const fail = spawnSync(process.execPath, [copy, bad], { encoding: "utf8" });
    assert.equal(fail.status, 1, fail.stdout + fail.stderr);
    assert.match(fail.stdout, /FAIL format/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

