import { describe, expect, it } from "vitest";
import {
  buildSpanTree,
  childrenOf,
  createSpan,
  findSpan,
  hashSpan,
  rootSpans,
  totalUsage,
  verifySpanHash,
} from "../src/span/index.js";
import type { Span } from "../src/types.js";
import { makeSpan, sid, TRACE_A } from "./helpers.js";

describe("createSpan", () => {
  it("seals a span with a content hash and computed duration", async () => {
    const span = await createSpan({
      traceId: TRACE_A,
      name: "plan",
      kind: "agent",
      startTime: 1000,
      endTime: 1200,
    });
    expect(span.durationMs).toBe(200);
    expect(span.hash).toMatch(/^[0-9a-f]{64}$/);
    expect(await verifySpanHash(span)).toBe(true);
  });

  it("detects tampering through the hash", async () => {
    const span = await makeSpan({ name: "x" });
    const tampered: Span = { ...span, name: "y" };
    expect(await verifySpanHash(tampered)).toBe(false);
  });

  it("rejects invalid input", async () => {
    await expect(
      createSpan({ traceId: TRACE_A, name: "", startTime: 0, endTime: 1 }),
    ).rejects.toThrow(/name/);
    await expect(
      createSpan({ traceId: TRACE_A, name: "x", startTime: 5, endTime: 1 }),
    ).rejects.toThrow(/endTime/);
    await expect(
      createSpan({
        traceId: TRACE_A,
        name: "x",
        startTime: 0,
        endTime: 1,
        attributes: { bad: Number.NaN },
      }),
    ).rejects.toThrow(/scalar/);
  });

  it("normalizes and validates token usage", async () => {
    await expect(
      createSpan({
        traceId: TRACE_A,
        name: "x",
        startTime: 0,
        endTime: 1,
        usage: { inputTokens: -1 },
      }),
    ).rejects.toThrow(/non-negative/);
    const span = await createSpan({
      traceId: TRACE_A,
      name: "x",
      startTime: 0,
      endTime: 1,
      usage: { inputTokens: 10, outputTokens: 5 },
    });
    expect(span.usage).toEqual({ inputTokens: 10, outputTokens: 5 });
  });

  it("hash ignores attribute key order", async () => {
    const a = await createSpan({
      traceId: TRACE_A,
      spanId: sid(1),
      name: "x",
      startTime: 0,
      endTime: 1,
      attributes: { b: 1, a: 2 },
    });
    const b = await createSpan({
      traceId: TRACE_A,
      spanId: sid(1),
      name: "x",
      startTime: 0,
      endTime: 1,
      attributes: { a: 2, b: 1 },
    });
    expect(a.hash).toBe(b.hash);
    expect(await hashSpan(a)).toBe(a.hash);
  });
});

describe("span tree", () => {
  it("builds a parent/child tree and finds roots and children", async () => {
    const root = await makeSpan({ name: "root", spanId: sid(1) });
    const child = await makeSpan({ name: "child", spanId: sid(2), parentSpanId: sid(1) });
    const grandchild = await makeSpan({ name: "gc", spanId: sid(3), parentSpanId: sid(2) });
    const spans = [grandchild, root, child];

    expect(rootSpans(spans).map((s) => s.name)).toEqual(["root"]);
    expect(childrenOf(spans, sid(1)).map((s) => s.name)).toEqual(["child"]);
    expect(findSpan(spans, sid(2))?.name).toBe("child");

    const tree = buildSpanTree(spans);
    expect(tree).toHaveLength(1);
    expect(tree[0]?.children[0]?.children[0]?.span.name).toBe("gc");
  });

  it("treats a dangling parent as a root", async () => {
    const orphan = await makeSpan({ name: "orphan", spanId: sid(4), parentSpanId: sid(99) });
    expect(rootSpans([orphan]).map((s) => s.name)).toEqual(["orphan"]);
  });

  it("sums usage across spans", async () => {
    const a = await makeSpan({
      name: "a",
      usage: { inputTokens: 10, outputTokens: 5, costUsd: 1 },
    });
    const b = await makeSpan({ name: "b", usage: { inputTokens: 2, costUsd: 0.5 } });
    const totals = totalUsage([a, b]);
    expect(totals.inputTokens).toBe(12);
    expect(totals.outputTokens).toBe(5);
    expect(totals.costUsd).toBe(1.5);
    expect(totals.totalTokens).toBe(17);
  });
});
