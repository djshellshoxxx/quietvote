// Structural validator for protocol/state/election-lifecycle.json.
// Usage: node protocol/state/validate-lifecycle.mjs [path]   (exit 0 = ok, 1 = failures, 2 = usage/read error)
// Pure node stdlib. Does not read PR #71 sources; citations are checked for presence only.

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const DEFAULT_PATH = new URL("./election-lifecycle.json", import.meta.url);
const EXTERNAL_KINDS = new Set(["external"]);
const GRAPH_KINDS = new Set(["entry", "derived"]);
const OK_SPEC_STATUS_WITHOUT_SPEC = new Set(["code-only"]);

// Returns an array of human-readable problem strings (empty = valid).
export function validateLifecycle(doc) {
  const errs = [];
  const err = (m) => errs.push(m);

  if (!doc || typeof doc !== "object") return ["document is not an object"];
  if (doc.format !== "qv-election-lifecycle/1") err(`format must be qv-election-lifecycle/1, got ${JSON.stringify(doc.format)}`);

  // states
  const states = Array.isArray(doc.states) ? doc.states : [];
  if (!Array.isArray(doc.states)) err("states must be an array");
  const names = new Set();
  for (const s of states) {
    if (!s || typeof s.name !== "string") { err("state without name"); continue; }
    if (names.has(s.name)) err(`duplicate state ${s.name}`);
    names.add(s.name);
    if (!Array.isArray(s.source) || s.source.length === 0) err(`state ${s.name} has no source citation`);
  }
  const initials = states.filter((s) => s.initial === true).map((s) => s.name);
  if (initials.length !== 1 || initials[0] !== "DRAFT") err(`exactly one initial state, DRAFT; got ${JSON.stringify(initials)}`);
  const terminal = new Set(states.filter((s) => s.terminal === true).map((s) => s.name));

  // transitions
  const trs = Array.isArray(doc.transitions) ? doc.transitions : [];
  const ids = new Set();
  const pairs = new Set();
  const out = new Map(); // state -> outgoing graph transitions
  for (const n of names) out.set(n, []);

  for (const t of trs) {
    const id = t.id ?? "(no id)";
    if (ids.has(id)) err(`duplicate transition id ${id}`);
    ids.add(id);

    const from = t.from;
    const to = t.to;
    const fromOk = from === null || from === "*" || names.has(from);
    if (!fromOk) err(`${id}: from references undefined state ${JSON.stringify(from)}`);
    if (!names.has(to)) err(`${id}: to references undefined state ${JSON.stringify(to)}`);
    if (typeof t.event !== "string" || t.event === "") err(`${id}: missing event`);

    if (EXTERNAL_KINDS.has(t.kind)) {
      // external transitions are outside the board/server graph; from may be null or "*"
    } else if (GRAPH_KINDS.has(t.kind)) {
      if (typeof from !== "string" || !names.has(from)) err(`${id}: ${t.kind} transition needs a defined from state`);
    } else {
      err(`${id}: unknown kind ${JSON.stringify(t.kind)}`);
    }

    const key = `${JSON.stringify(from)}|${t.event}`;
    if (pairs.has(key)) err(`${id}: duplicate (from,event) ${key}`);
    pairs.add(key);

    if (!Array.isArray(t.code) || t.code.length === 0) err(`${id}: no code citation`);
    if (!OK_SPEC_STATUS_WITHOUT_SPEC.has(t.spec_status)) {
      if (!Array.isArray(t.spec) || t.spec.length === 0) err(`${id}: no spec citation (spec_status ${JSON.stringify(t.spec_status)})`);
    }

    if (GRAPH_KINDS.has(t.kind) && typeof from === "string" && names.has(from) && names.has(to)) {
      out.get(from).push(t);
    }
  }

  // entry type gates: an entry transition's entry_type must be allowed in its from-state.
  // Transitions whose from-state is listed in known_unreachable are checked for presence only (no gate list exists).
  const gates = doc.entry_type_gates ?? {};
  const knownSet = new Set((doc.known_unreachable ?? []).map((k) => k.state));
  for (const t of trs) {
    if (t.kind !== "entry" || typeof t.from !== "string") continue;
    if (knownSet.has(t.from)) continue;
    const allowed = gates[t.from];
    if (!Array.isArray(allowed)) { err(`${t.id}: entry_type_gates has no list for ${t.from}`); continue; }
    const et = t.entry_type ?? t.event;
    if (!allowed.includes(et)) err(`${t.id}: entry_type ${et} not allowed in ${t.from} (entry_type_gates)`);
  }

  // terminal states have no outgoing graph transitions
  for (const name of terminal) {
    const o = out.get(name) ?? [];
    if (o.length) err(`terminal state ${name} has outgoing transitions: ${o.map((t) => t.id).join(", ")}`);
  }

  // reachability from DRAFT over graph transitions; external transitions (outside the board/server graph)
  // are entry points, so their targets count as reachable.
  const reached = new Set(["DRAFT"]);
  const queue = ["DRAFT"];
  for (const t of trs) {
    if (EXTERNAL_KINDS.has(t.kind) && names.has(t.to) && !reached.has(t.to)) { reached.add(t.to); queue.push(t.to); }
  }
  while (queue.length) {
    const cur = queue.shift();
    for (const t of out.get(cur) ?? []) {
      if (!reached.has(t.to)) { reached.add(t.to); queue.push(t.to); }
    }
  }
  const known = new Map((doc.known_unreachable ?? []).map((k) => [k.state, k]));
  for (const name of names) {
    if (reached.has(name)) {
      if (known.has(name)) err(`${name} is reachable but listed in known_unreachable`);
      continue;
    }
    if (!known.has(name)) err(`state ${name} unreachable from DRAFT and not listed in known_unreachable`);
  }
  for (const [name] of known) {
    if (!names.has(name)) err(`known_unreachable references undefined state ${name}`);
  }

  // dead ends: non-terminal states need an outgoing graph transition
  for (const name of names) {
    if (terminal.has(name) || knownSet.has(name)) continue;
    if ((out.get(name) ?? []).length === 0) err(`non-terminal state ${name} has no outgoing transition (dead end)`);
  }

  return errs;
}

function main(argv) {
  const path = argv[2] ? argv[2] : fileURLToPath(DEFAULT_PATH);
  let doc;
  try {
    doc = JSON.parse(readFileSync(path, "utf8"));
  } catch (e) {
    process.stderr.write(`cannot read ${path}: ${e.message}\n`);
    return 2;
  }
  const errs = validateLifecycle(doc);
  if (errs.length) {
    for (const e of errs) process.stdout.write(`FAIL ${e}\n`);
    process.stdout.write(`lifecycle: ${errs.length} problem(s)\n`);
    return 1;
  }
  process.stdout.write(`lifecycle: ok (${doc.states.length} states, ${doc.transitions.length} transitions)\n`);
  return 0;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  process.exitCode = main(process.argv);
}
