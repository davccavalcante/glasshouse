import { describe, expect, it } from "vitest";
import {
  type AgentGraph,
  buildAgentGraph,
  findCycles,
  toDot,
  toMermaid,
} from "../src/graph/index.js";
import { detectLoops } from "../src/loops/index.js";
import { fromOtlpSpan, toOtlpSpan } from "../src/otel/index.js";
import { makeSpan } from "./helpers.js";

function graphOf(ids: string[], edges: Array<[string, string]>): AgentGraph {
  return {
    traceId: "t",
    nodes: ids.map((id) => ({
      id,
      spanCount: 1,
      kinds: {},
      inputTokens: 0,
      outputTokens: 0,
      totalTokens: 0,
      costUsd: 0,
      errorCount: 0,
      totalDurationMs: 0,
      models: [],
    })),
    edges: edges.map(([from, to]) => ({ from, to, count: 1, kinds: [] })),
  };
}

describe("findCycles correctness (review fixes)", () => {
  it("reports a single directed cycle exactly once", () => {
    const cycles = findCycles(
      graphOf(
        ["a", "b", "c"],
        [
          ["a", "b"],
          ["b", "c"],
          ["c", "a"],
        ],
      ),
    );
    expect(cycles).toHaveLength(1);
    expect(cycles[0]).toEqual(["a", "b", "c"]);
  });

  it("reports a self-loop as a single-node cycle", () => {
    expect(findCycles(graphOf(["x"], [["x", "x"]]))).toEqual([["x"]]);
  });

  it("stays linear-time and empty on a wide acyclic fan-in DAG", () => {
    const layers = 6;
    const width = 4;
    const ids: string[] = [];
    const edges: Array<[string, string]> = [];
    for (let l = 0; l < layers; l += 1) {
      for (let w = 0; w < width; w += 1) {
        ids.push(`L${l}_${w}`);
      }
    }
    for (let l = 0; l < layers - 1; l += 1) {
      for (let a = 0; a < width; a += 1) {
        for (let b = 0; b < width; b += 1) {
          edges.push([`L${l}_${a}`, `L${l + 1}_${b}`]);
        }
      }
    }
    const start = performance.now();
    const cycles = findCycles(graphOf(ids, edges));
    const elapsed = performance.now() - start;
    expect(cycles).toHaveLength(0);
    expect(elapsed).toBeLessThan(50);
  });
});

describe("graph render escaping (review fix)", () => {
  it("neutralizes a malicious agent id in Mermaid and DOT labels", async () => {
    const span = await makeSpan({ name: "x", agentId: 'evil"]click' });
    const graph = buildAgentGraph([span]);
    const mermaid = toMermaid(graph);
    const dot = toDot(graph);
    expect(mermaid).not.toContain('evil"]click');
    expect(dot).not.toContain('evil"]');
  });
});

describe("loop severity unit (review fix)", () => {
  it("scales ping-pong severity by exchanges, not raw span count", async () => {
    const agents = ["a", "b", "a", "b", "a", "b", "a", "b"];
    const spans = [];
    for (const agent of agents) {
      spans.push(await makeSpan({ name: "handoff", kind: "handoff", agentId: agent }));
    }
    const findings = detectLoops(spans, { repeatThreshold: 99, pingPongThreshold: 2 });
    const pingpong = findings.find((f) => f.kind === "pingpong");
    expect(pingpong?.occurrences).toBe(4);
    expect(pingpong?.severity).toBe("medium");
  });
});

describe("otel ingest validation (review fix)", () => {
  it("rejects a malformed ingested spanId", async () => {
    const span = await makeSpan({ name: "x" });
    const otlp = { ...toOtlpSpan(span), spanId: "nothex" };
    await expect(fromOtlpSpan(otlp)).rejects.toThrow(/Span id/);
  });
});
