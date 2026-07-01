import { describe, expect, it } from "vitest";
import {
  buildAgentGraph,
  findCycles,
  hasCycle,
  toDot,
  toMermaid,
  UNATTRIBUTED,
} from "../src/graph/index.js";
import { makeSpan, sid } from "./helpers.js";

async function swarm() {
  const orchestrator = await makeSpan({ name: "plan", spanId: sid(1), agentId: "orchestrator" });
  const research = await makeSpan({
    name: "research",
    spanId: sid(2),
    parentSpanId: sid(1),
    agentId: "researcher",
    usage: { inputTokens: 100, outputTokens: 50, costUsd: 0.002 },
  });
  const llm = await makeSpan({
    name: "chat",
    spanId: sid(3),
    parentSpanId: sid(2),
    kind: "llm",
    model: "gpt",
  });
  const fix = await makeSpan({
    name: "fix",
    spanId: sid(4),
    parentSpanId: sid(1),
    agentId: "fixer",
    status: { code: "error", message: "boom" },
  });
  return [orchestrator, research, llm, fix];
}

describe("buildAgentGraph", () => {
  it("aggregates agents and draws handoff edges", async () => {
    const graph = buildAgentGraph(await swarm());
    const ids = graph.nodes.map((n) => n.id).sort();
    expect(ids).toEqual(["fixer", "orchestrator", "researcher"]);

    const researcher = graph.nodes.find((n) => n.id === "researcher");
    expect(researcher?.totalTokens).toBe(150);
    expect(researcher?.models).toContain("gpt");

    const fixer = graph.nodes.find((n) => n.id === "fixer");
    expect(fixer?.errorCount).toBe(1);

    expect(graph.edges.some((e) => e.from === "orchestrator" && e.to === "researcher")).toBe(true);
    expect(graph.edges.some((e) => e.from === "orchestrator" && e.to === "fixer")).toBe(true);
  });

  it("buckets unattributed spans", async () => {
    const span = await makeSpan({ name: "anon", spanId: sid(9) });
    const graph = buildAgentGraph([span]);
    expect(graph.nodes[0]?.id).toBe(UNATTRIBUTED);
  });

  it("renders Mermaid and DOT", async () => {
    const graph = buildAgentGraph(await swarm());
    const mermaid = toMermaid(graph);
    expect(mermaid).toContain("graph TD");
    expect(mermaid).toContain("-->");
    const dot = toDot(graph);
    expect(dot).toContain("digraph glasshouse");
    expect(dot).toContain("->");
  });
});

describe("findCycles", () => {
  it("reports an acyclic graph as having no cycles", async () => {
    const graph = buildAgentGraph(await swarm());
    expect(hasCycle(graph)).toBe(false);
    expect(findCycles(graph)).toHaveLength(0);
  });

  it("detects a cycle between two agents", async () => {
    const a = await makeSpan({ name: "a", spanId: sid(1), agentId: "alpha" });
    const b = await makeSpan({ name: "b", spanId: sid(2), parentSpanId: sid(1), agentId: "beta" });
    const back = await makeSpan({
      name: "c",
      spanId: sid(3),
      parentSpanId: sid(2),
      agentId: "alpha",
    });
    const graph = buildAgentGraph([a, b, back]);
    expect(hasCycle(graph)).toBe(true);
    expect(findCycles(graph).length).toBeGreaterThan(0);
  });
});
