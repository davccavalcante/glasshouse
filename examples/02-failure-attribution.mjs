// A failing run, and the question that matters: who failed? The orchestrator's
// span errors because its child failed, but attribution blames the leaf origin.
// Run: node examples/02-failure-attribution.mjs

import { createGlasshouse } from "../dist/index.js";

const gh = createGlasshouse();

const orchestrator = gh.startSpan("orchestrate", { kind: "agent", agentId: "orchestrator" });
const worker = orchestrator.startChild("call-tool", { kind: "tool", agentId: "worker" });
worker.recordError(new Error("schema validation failed"));
await worker.end();
orchestrator.recordError(new Error("child failed"));
await orchestrator.end();

const attribution = gh.attribute();
console.log("Failed:", attribution.failed);
console.log("Root cause agent:", attribution.culpritAgent);
console.log("Root cause message:", attribution.rootCause?.message);
console.log("\nBlame ranking:");
for (const blame of attribution.blames) {
  console.log(
    `  ${blame.score.toFixed(2)}  ${blame.agentId ?? "(none)"}  ${blame.name}  (${blame.reason})`,
  );
}
