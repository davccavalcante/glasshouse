import { describe, expect, it } from "vitest";
import { AlertDispatcher, memoryChannel } from "../src/alerts/index.js";
import { createGlasshouse } from "../src/glasshouse/index.js";
import { seededRandomSource } from "../src/ids.js";
import { generateSigningKeyPair, verifySnapshotSignature } from "../src/signing/index.js";

function fixedClock(start = 1000, step = 10) {
  let now = start;
  return () => {
    const value = now;
    now += step;
    return value;
  };
}

async function build() {
  const gh = createGlasshouse({ audit: true, clock: fixedClock(), random: seededRandomSource(1) });
  const plan = gh.startSpan("plan", { kind: "agent", agentId: "orchestrator" });
  await plan.end();
  const research = gh.startSpan("research", { kind: "agent", agentId: "researcher", parent: plan });
  research.setUsage({ inputTokens: 100, outputTokens: 50, costUsd: 0.002 });
  await research.end();
  const fix = gh.startSpan("fix", { kind: "tool", agentId: "fixer", parent: plan });
  fix.recordError(new Error("boom"));
  await fix.end();
  return { gh, traceId: plan.traceId };
}

describe("Glasshouse facade", () => {
  it("builds a graph, attributes failure and totals usage", async () => {
    const { gh, traceId } = await build();
    expect(gh.spans).toHaveLength(3);
    const graph = gh.graph(traceId);
    expect(graph.nodes.map((n) => n.id).sort()).toEqual(["fixer", "orchestrator", "researcher"]);
    expect(gh.mermaid(traceId)).toContain("graph TD");

    const attribution = gh.attribute(traceId);
    expect(attribution.culpritAgent).toBe("fixer");

    const totals = gh.totals(traceId);
    expect(totals.inputTokens).toBe(100);
    expect(gh.loops(traceId)).toEqual([]);
  });

  it("keeps an audit chain and verifies it", async () => {
    const { gh } = await build();
    expect(gh.auditTrail()).toHaveLength(3);
    expect((await gh.verifyAudit()).valid).toBe(true);
  });

  it("seals a snapshot with a verifiable signature", async () => {
    const { gh, traceId } = await build();
    const { publicKey, privateKey } = await generateSigningKeyPair();
    const sealed = await gh.sealedSnapshot(traceId, privateKey, publicKey);
    expect(sealed.snapshot.spanCount).toBe(3);
    expect(await verifySnapshotSignature(sealed)).toBe(true);
  });

  it("exports OTLP and dispatches alerts", async () => {
    const channel = memoryChannel();
    const dispatcher = new AlertDispatcher({ channels: [channel] });
    const gh = createGlasshouse({ dispatcher });
    await gh.observe("x", () => 1, { agentId: "a" });
    const otlp = gh.toOtlp();
    expect(otlp.resourceSpans[0]?.scopeSpans[0]?.spans).toHaveLength(1);
    await gh.alert({ title: "t", message: "m", severity: "high" });
    expect(channel.alerts).toHaveLength(1);
  });

  it("verifies trivially when auditing is disabled", async () => {
    const gh = createGlasshouse();
    expect((await gh.verifyAudit()).valid).toBe(true);
    expect(gh.auditTrail()).toEqual([]);
  });
});
