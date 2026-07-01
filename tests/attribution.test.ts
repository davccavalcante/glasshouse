import { describe, expect, it } from "vitest";
import { attributeFailure } from "../src/attribution/index.js";
import { makeSpan, sid } from "./helpers.js";

describe("attributeFailure", () => {
  it("reports no failure for a clean trace", async () => {
    const span = await makeSpan({ name: "ok", agentId: "a" });
    const result = attributeFailure([span]);
    expect(result.failed).toBe(false);
    expect(result.errorCount).toBe(0);
    expect(result.rootCause).toBeUndefined();
  });

  it("blames the leaf origin over the cascading parent", async () => {
    const parent = await makeSpan({
      name: "orchestrate",
      spanId: sid(1),
      agentId: "orchestrator",
      startTime: 1000,
      endTime: 2000,
      status: { code: "error", message: "child failed" },
    });
    const leaf = await makeSpan({
      name: "tool-call",
      spanId: sid(2),
      parentSpanId: sid(1),
      agentId: "worker",
      startTime: 1100,
      endTime: 1200,
      status: { code: "error", message: "boom" },
    });
    const result = attributeFailure([parent, leaf]);
    expect(result.failed).toBe(true);
    expect(result.errorCount).toBe(2);
    expect(result.rootCause?.spanId).toBe(sid(2));
    expect(result.culpritAgent).toBe("worker");
    expect(result.rootCause?.message).toBe("boom");
    expect(result.propagation[0]).toBe(sid(1));
  });

  it("ranks blames so the top score is the culprit", async () => {
    const a = await makeSpan({
      name: "a",
      spanId: sid(3),
      agentId: "x",
      status: { code: "error" },
    });
    const result = attributeFailure([a]);
    expect(result.blames[0]?.spanId).toBe(sid(3));
    expect(result.blames[0]?.score).toBeGreaterThan(0.5);
  });
});
