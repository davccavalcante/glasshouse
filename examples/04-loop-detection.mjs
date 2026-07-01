// Catch a swarm spinning. Two agents bounce a task back and forth, and one
// agent retries the same tool over and over. Both are wasted work the agent
// graph would not reveal on its own.
// Run: node examples/04-loop-detection.mjs

import { createGlasshouse } from "../dist/index.js";

const gh = createGlasshouse();

// Ping-pong: planner and critic never converge.
for (let round = 0; round < 4; round += 1) {
  await gh.observe("propose", () => {}, { kind: "handoff", agentId: "planner" });
  await gh.observe("reject", () => {}, { kind: "handoff", agentId: "critic" });
}

// Repeat: the fixer retries the same failing tool.
for (let attempt = 0; attempt < 5; attempt += 1) {
  await gh.observe("retry-patch", () => {}, { kind: "tool", agentId: "fixer" });
}

const findings = gh.loops();
for (const finding of findings) {
  console.log(
    `${finding.kind.toUpperCase().padEnd(9)} severity=${finding.severity} occurrences=${finding.occurrences} agents=${finding.agents.join(", ")}`,
  );
}
console.log("\nTotal loop findings:", findings.length);
