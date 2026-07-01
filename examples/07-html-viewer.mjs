// Render a self-contained HTML viewer for a trace: one static file you can open
// from file://, with the agent graph, the span table, the failure attribution,
// and the audit head, no server and no runtime dependency.
// Run: node examples/07-html-viewer.mjs

import { writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createGlasshouse } from "../dist/index.js";

const gh = createGlasshouse({ audit: true });

const plan = gh.startSpan("plan", { kind: "agent", agentId: "orchestrator" });
await plan.end();
const research = gh.startSpan("research", { kind: "agent", agentId: "researcher", parent: plan });
research
  .setModel("gpt-mini", "openai")
  .setUsage({ inputTokens: 220, outputTokens: 90, costUsd: 0.004 });
await research.end();
const fix = gh.startSpan("apply-fix", { kind: "tool", agentId: "fixer", parent: plan });
fix.recordError(new Error("patch did not apply"));
await fix.end();

const html = gh.toHtml(plan.traceId, { title: "Incident trace" });
const out = join(tmpdir(), "glasshouse-trace.html");
writeFileSync(out, html, "utf8");

console.log("Spans:", gh.spans.length);
console.log("Audit chain valid:", (await gh.verifyAudit()).valid);
console.log("HTML bytes:", html.length);
console.log("Open this in a browser:", out);
