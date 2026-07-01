// Measure the real throughput of the node-free core against dist: span creation
// (with content hashing), agent-graph construction, loop detection, audit-chain
// linking, and streaming drift detection. Numbers in the docs come from running
// this. Run: node benchmarks/observability-throughput.mjs

import {
  AuditChain,
  asTraceId,
  buildAgentGraph,
  createSpan,
  detectLoops,
  ZScoreDriftDetector,
} from "../dist/index.js";

const TRACE = asTraceId("a".repeat(32));

function fmt(n) {
  return n.toLocaleString("en-US");
}

async function buildSpans(count) {
  const spans = [];
  const agents = ["orchestrator", "researcher", "fixer", "verifier"];
  let previousSpanId;
  for (let i = 0; i < count; i += 1) {
    const span = await createSpan({
      traceId: TRACE,
      name: `step-${i % 50}`,
      kind: i % 4 === 0 ? "agent" : "tool",
      agentId: agents[i % agents.length],
      ...(previousSpanId !== undefined ? { parentSpanId: previousSpanId } : {}),
      startTime: 1000 + i,
      endTime: 1000 + i + (i % 7),
      usage: { inputTokens: i % 200, outputTokens: i % 90, costUsd: (i % 100) / 100000 },
    });
    spans.push(span);
    previousSpanId = span.spanId;
  }
  return spans;
}

const SPAN_COUNT = 20_000;

let start = performance.now();
const spans = await buildSpans(SPAN_COUNT);
const buildMs = performance.now() - start;

start = performance.now();
const graph = buildAgentGraph(spans);
const graphMs = performance.now() - start;

start = performance.now();
const loops = detectLoops(spans);
const loopsMs = performance.now() - start;

start = performance.now();
const chain = new AuditChain();
for (const span of spans) {
  await chain.append(span);
}
const auditMs = performance.now() - start;

const DRIFT_POINTS = 500_000;
const detector = new ZScoreDriftDetector({ warmup: 100 });
start = performance.now();
for (let i = 0; i < DRIFT_POINTS; i += 1) {
  detector.observe(100 + Math.sin(i / 7) * 5);
}
const driftMs = performance.now() - start;

console.log("Glasshouse throughput (node-free core, against dist)\n");
console.log(
  `Spans created (hashed):   ${fmt(SPAN_COUNT)} in ${buildMs.toFixed(0)} ms  =>  ${fmt(Math.round(SPAN_COUNT / (buildMs / 1000)))} spans/s`,
);
console.log(
  `Agent graph built:        ${fmt(SPAN_COUNT)} spans in ${graphMs.toFixed(1)} ms  (${graph.nodes.length} nodes, ${graph.edges.length} edges)`,
);
console.log(
  `Loop detection:           ${fmt(SPAN_COUNT)} spans in ${loopsMs.toFixed(1)} ms  (${loops.length} findings)`,
);
console.log(
  `Audit chain linked:       ${fmt(SPAN_COUNT)} entries in ${auditMs.toFixed(0)} ms  =>  ${fmt(Math.round(SPAN_COUNT / (auditMs / 1000)))} entries/s`,
);
console.log(
  `Drift detection:          ${fmt(DRIFT_POINTS)} points in ${driftMs.toFixed(0)} ms  =>  ${fmt(Math.round(DRIFT_POINTS / (driftMs / 1000)))} points/s`,
);
