import { describe, expect, it } from "vitest";
import {
  createGraphTool,
  createQueryTool,
  createTraceResource,
  createTraceTool,
  createTraceTools,
  type TraceSource,
} from "../src/mcp/index.js";
import { makeSpan, sid, TRACE_A } from "./helpers.js";

async function source(): Promise<TraceSource> {
  const spans = [
    await makeSpan({ name: "plan", spanId: sid(1), agentId: "orchestrator", traceId: TRACE_A }),
    await makeSpan({
      name: "fix",
      spanId: sid(2),
      parentSpanId: sid(1),
      agentId: "fixer",
      traceId: TRACE_A,
      status: { code: "error" },
    }),
  ];
  return { spans };
}

describe("mcp tools", () => {
  it("exposes three trace tools", async () => {
    const tools = createTraceTools(await source());
    expect(tools.map((t) => t.name)).toEqual([
      "glasshouse_trace",
      "glasshouse_graph",
      "glasshouse_query",
    ]);
  });

  it("trace tool returns spans as JSON", async () => {
    const tool = createTraceTool(await source());
    const result = await tool.handler({ traceId: TRACE_A });
    const payload = JSON.parse(result.content[0]?.text ?? "{}");
    expect(payload.count).toBe(2);
  });

  it("graph tool returns Mermaid and structured graph", async () => {
    const tool = createGraphTool(await source());
    const result = await tool.handler({});
    const payload = JSON.parse(result.content[0]?.text ?? "{}");
    expect(payload.mermaid).toContain("graph TD");
    expect(payload.graph.nodes.length).toBeGreaterThanOrEqual(2);
  });

  it("query tool filters by status", async () => {
    const tool = createQueryTool(await source());
    const result = await tool.handler({ status: "error" });
    const payload = JSON.parse(result.content[0]?.text ?? "{}");
    expect(payload.count).toBe(1);
    expect(payload.spans[0].name).toBe("fix");
  });

  it("resource reads the current spans", async () => {
    const resource = createTraceResource(await source());
    const read = await resource.read();
    expect(read.mimeType).toBe("application/json");
    expect(JSON.parse(read.text).count).toBe(2);
  });
});
