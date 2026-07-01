// Smoke test the compiled dist end to end: the ESM build, the CJS build, and the
// CLI binary. Runs against dist/, not src/, so it catches packaging regressions
// (wrong export paths, broken CJS interop, a missing CLI shebang) that a unit
// test against source would miss. Exits non-zero on the first failed assertion.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "..");

const {
  createGlasshouse,
  generateSigningKeyPair,
  verifySnapshotSignature,
  buildAgentGraph,
  detectLoops,
} = await import(resolve(root, "dist/index.js"));

// 1. Observe a small multi-agent trace.
const gh = createGlasshouse({ audit: true });

const plan = gh.startSpan("plan", { kind: "agent", agentId: "orchestrator" });
await plan.end();
const traceId = plan.traceId;

const research = gh.startSpan("research", {
  kind: "agent",
  agentId: "researcher",
  parent: plan,
});
research.setUsage({ inputTokens: 100, outputTokens: 50, costUsd: 0.002 });
await research.end();

const llm = gh.startSpan("chat", { kind: "llm", model: "gpt-mini", parent: research });
llm.setUsage({ inputTokens: 200, outputTokens: 120, costUsd: 0.004 });
await llm.end();

const fix = gh.startSpan("apply-fix", { kind: "tool", agentId: "fixer", parent: plan });
fix.recordError(new Error("patch did not apply"));
await fix.end();

const observed = await gh.observe(
  "summarize",
  (span) => {
    span.setAgent("orchestrator");
    return "done";
  },
  { kind: "reasoning", parent: plan },
);
assert.equal(observed, "done");

assert.equal(gh.spans.length, 5, "expected five spans");

// 2. Agent graph has the agents and the handoff edges.
const graph = gh.graph(traceId);
const nodeIds = graph.nodes.map((node) => node.id).sort();
assert.ok(nodeIds.includes("orchestrator"), "graph has orchestrator");
assert.ok(nodeIds.includes("researcher"), "graph has researcher");
assert.ok(nodeIds.includes("fixer"), "graph has fixer");
assert.ok(graph.edges.some((edge) => edge.from === "orchestrator" && edge.to === "fixer"));

const mermaid = gh.mermaid(traceId);
assert.ok(mermaid.startsWith("graph TD"), "mermaid renders");

// 3. Failure attribution names the fixer.
const attribution = gh.attribute(traceId);
assert.equal(attribution.failed, true, "trace is attributed as failed");
assert.equal(attribution.culpritAgent, "fixer", "fixer is blamed");

// 4. Totals aggregate usage.
const totals = gh.totals(traceId);
assert.equal(totals.inputTokens, 300, "input tokens summed");
assert.equal(totals.outputTokens, 170, "output tokens summed");

// 5. Audit chain is intact.
const audit = await gh.verifyAudit();
assert.equal(audit.valid, true, "audit chain verifies");
assert.equal(gh.auditTrail().length, 5, "audit chain has five entries");

// 6. Ed25519-signed snapshot round-trips.
const { publicKey, privateKey } = await generateSigningKeyPair();
const sealed = await gh.sealedSnapshot(traceId, privateKey, publicKey);
assert.equal(await verifySnapshotSignature(sealed), true, "snapshot signature verifies");

// 7. Standalone helpers from the root work too.
assert.ok(typeof buildAgentGraph === "function");
assert.ok(Array.isArray(detectLoops(gh.spans)));

// 8. CJS build is importable and shaped.
const require = createRequire(import.meta.url);
const cjs = require(resolve(root, "dist/index.cjs"));
assert.equal(typeof cjs.createGlasshouse, "function", "CJS exposes createGlasshouse");
assert.equal(typeof cjs.Tracer, "function", "CJS exposes Tracer");

// 9. CLI binary: --help and --version exit 0 with the expected output.
const help = spawnSync(process.execPath, [resolve(root, "dist/cli/index.js"), "--help"], {
  encoding: "utf8",
});
assert.equal(help.status, 0, "CLI --help exits 0");
assert.ok(help.stdout.includes("glasshouse"), "CLI --help mentions glasshouse");

const version = spawnSync(process.execPath, [resolve(root, "dist/cli/index.js"), "--version"], {
  encoding: "utf8",
});
assert.equal(version.status, 0, "CLI --version exits 0");
assert.ok(version.stdout.includes("1.0.0"), "CLI --version prints 1.0.0");

// 10. CLI view: render a self-contained HTML viewer from a spans file.
const spansFile = resolve(tmpdir(), `glasshouse-smoke-${process.pid}-spans.json`);
const sealedFile = resolve(tmpdir(), `glasshouse-smoke-${process.pid}-sealed.json`);
const tamperedFile = resolve(tmpdir(), `glasshouse-smoke-${process.pid}-tampered.json`);
writeFileSync(spansFile, JSON.stringify(gh.spans), "utf8");
writeFileSync(sealedFile, JSON.stringify(sealed), "utf8");
const tampered = gh.spans.map((s, i) => (i === 0 ? { ...s, name: "tampered" } : s));
writeFileSync(tamperedFile, JSON.stringify(tampered), "utf8");

const view = spawnSync(process.execPath, [resolve(root, "dist/cli/index.js"), "view", spansFile], {
  encoding: "utf8",
});
assert.equal(view.status, 0, "CLI view exits 0");
assert.ok(view.stdout.includes("<!doctype html>"), "CLI view emits HTML");
assert.ok(view.stdout.includes("Agent graph"), "CLI view renders the agent graph");

// 11. CLI verify: a sealed snapshot checks the Ed25519 signature and per-span hashes.
const verifySealed = spawnSync(
  process.execPath,
  [resolve(root, "dist/cli/index.js"), "verify", sealedFile],
  {
    encoding: "utf8",
  },
);
assert.equal(verifySealed.status, 0, "CLI verify (sealed) exits 0");
assert.ok(
  verifySealed.stdout.includes("Ed25519 signature: valid"),
  "CLI verify checks the signature",
);

// 12. CLI verify: a tampered spans file fails with exit code 21.
const verifyTampered = spawnSync(
  process.execPath,
  [resolve(root, "dist/cli/index.js"), "verify", tamperedFile],
  {
    encoding: "utf8",
  },
);
assert.equal(verifyTampered.status, 21, "CLI verify on a tampered trace exits 21");

// 13. CLI view of a sealed snapshot populates the integrity panel (signature + audit head).
const viewSealed = spawnSync(
  process.execPath,
  [resolve(root, "dist/cli/index.js"), "view", sealedFile],
  {
    encoding: "utf8",
  },
);
assert.equal(viewSealed.status, 0, "CLI view (sealed) exits 0");
assert.ok(
  viewSealed.stdout.includes("Ed25519"),
  "CLI view of a sealed snapshot shows the signature",
);
assert.ok(
  !viewSealed.stdout.includes("No audit head or signature attached"),
  "a sealed view populates the integrity panel instead of the empty state",
);

// 14. CLI verify --pubkey: pinning the correct signer key passes; a wrong key fails with 21.
const pubkeyFile = resolve(tmpdir(), `glasshouse-smoke-${process.pid}-pubkey.json`);
const wrongKeyFile = resolve(tmpdir(), `glasshouse-smoke-${process.pid}-wrongkey.json`);
writeFileSync(pubkeyFile, JSON.stringify(publicKey), "utf8");
const wrong = await generateSigningKeyPair();
writeFileSync(wrongKeyFile, JSON.stringify(wrong.publicKey), "utf8");

const verifyPinned = spawnSync(
  process.execPath,
  [resolve(root, "dist/cli/index.js"), "verify", sealedFile, "--pubkey", pubkeyFile],
  { encoding: "utf8" },
);
assert.equal(verifyPinned.status, 0, "CLI verify with the correct pinned key exits 0");
assert.ok(
  verifyPinned.stdout.includes("valid against pinned key"),
  "pinned verify reports validation against the pinned key",
);

const verifyWrongPin = spawnSync(
  process.execPath,
  [resolve(root, "dist/cli/index.js"), "verify", sealedFile, "--pubkey", wrongKeyFile],
  { encoding: "utf8" },
);
assert.equal(verifyWrongPin.status, 21, "CLI verify with a wrong pinned key exits 21");

console.log("smoke:dist OK");
