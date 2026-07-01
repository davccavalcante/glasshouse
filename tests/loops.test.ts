import { describe, expect, it } from "vitest";
import { detectLoops } from "../src/loops/index.js";
import { makeSpan } from "./helpers.js";

describe("detectLoops", () => {
  it("finds a consecutive repeat loop", async () => {
    const spans = [];
    for (let i = 0; i < 5; i += 1) {
      spans.push(await makeSpan({ name: "retry", kind: "tool", agentId: "looper" }));
    }
    const findings = detectLoops(spans, { repeatThreshold: 3 });
    const repeat = findings.find((f) => f.kind === "repeat");
    expect(repeat).toBeDefined();
    expect(repeat?.occurrences).toBe(5);
    expect(repeat?.severity).toBe("medium");
  });

  it("does not flag below the threshold", async () => {
    const spans = [
      await makeSpan({ name: "step", kind: "tool", agentId: "a" }),
      await makeSpan({ name: "step", kind: "tool", agentId: "a" }),
    ];
    expect(detectLoops(spans, { repeatThreshold: 3 })).toHaveLength(0);
  });

  it("detects ping-pong between two agents", async () => {
    const agents = ["alpha", "beta", "alpha", "beta", "alpha", "beta"];
    const spans = [];
    for (const agent of agents) {
      spans.push(await makeSpan({ name: "handoff", kind: "handoff", agentId: agent }));
    }
    const findings = detectLoops(spans, { repeatThreshold: 99, pingPongThreshold: 2 });
    const pingpong = findings.find((f) => f.kind === "pingpong");
    expect(pingpong).toBeDefined();
    expect([...(pingpong?.agents ?? [])].sort()).toEqual(["alpha", "beta"]);
    expect(pingpong?.occurrences).toBeGreaterThanOrEqual(3);
  });

  it("respects a custom signature", async () => {
    const spans = [
      await makeSpan({ name: "a", agentId: "x" }),
      await makeSpan({ name: "b", agentId: "x" }),
      await makeSpan({ name: "c", agentId: "x" }),
    ];
    const findings = detectLoops(spans, {
      repeatThreshold: 3,
      signature: (span) => span.agentId ?? "",
    });
    expect(findings.some((f) => f.kind === "repeat")).toBe(true);
  });
});
