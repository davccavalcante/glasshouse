// Observe a small multi-agent run and print the agent graph. This is the
// everyday use: wrap each agent's work in `observe`, then read the glass.
// Run: node examples/01-observe-a-swarm.mjs

import { createGlasshouse } from "../dist/index.js";

const gh = createGlasshouse();

await gh.observe(
  "plan",
  async (span) => {
    span.setAttribute("task", "fix the failing test");
    await gh.observe(
      "research",
      (child) => {
        child
          .setModel("gpt-mini", "openai")
          .setUsage({ inputTokens: 220, outputTokens: 90, costUsd: 0.004 });
      },
      { kind: "llm", agentId: "researcher", parent: span },
    );
    await gh.observe(
      "apply",
      (child) => {
        child.setUsage({ inputTokens: 60, outputTokens: 200, costUsd: 0.006 });
      },
      { kind: "tool", agentId: "fixer", parent: span },
    );
  },
  { kind: "agent", agentId: "orchestrator" },
);

console.log("Spans observed:", gh.spans.length);
console.log("Totals:", gh.totals());
console.log("\nAgent graph (Mermaid):\n");
console.log(gh.mermaid());
