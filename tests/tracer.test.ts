import { describe, expect, it, vi } from "vitest";
import { seededRandomSource } from "../src/ids.js";
import { InMemorySpanExporter, Tracer } from "../src/tracer/index.js";

function fixedClock(start = 1000, step = 10) {
  let now = start;
  return () => {
    const value = now;
    now += step;
    return value;
  };
}

describe("Tracer", () => {
  it("observe seals an ok span on success", async () => {
    const tracer = new Tracer({ clock: fixedClock(), random: seededRandomSource(1) });
    const result = await tracer.observe("plan", (span) => {
      span.setAttribute("k", "v");
      return 42;
    });
    expect(result).toBe(42);
    expect(tracer.spans).toHaveLength(1);
    const span = tracer.spans[0];
    expect(span?.status.code).toBe("ok");
    expect(span?.attributes.k).toBe("v");
    expect(span?.durationMs).toBe(10);
  });

  it("observe records an error span and rethrows", async () => {
    const tracer = new Tracer({ clock: fixedClock(), random: seededRandomSource(2) });
    await expect(
      tracer.observe("boom", () => {
        throw new Error("kaboom");
      }),
    ).rejects.toThrow("kaboom");
    const span = tracer.spans[0];
    expect(span?.status.code).toBe("error");
    expect(span?.status.message).toBe("kaboom");
    expect(span?.events.some((e) => e.name === "exception")).toBe(true);
  });

  it("child spans share the trace and point back", async () => {
    const tracer = new Tracer({ clock: fixedClock(), random: seededRandomSource(3) });
    const parent = tracer.startSpan("parent", { agentId: "a" });
    const child = parent.startChild("child", { agentId: "b" });
    await child.end();
    await parent.end();
    expect(child.traceId).toBe(parent.traceId);
    expect(child.parentSpanId).toBe(parent.spanId);
  });

  it("end is idempotent", async () => {
    const tracer = new Tracer({ clock: fixedClock(), random: seededRandomSource(4) });
    const span = tracer.startSpan("once");
    const first = await span.end();
    const second = await span.end();
    expect(first).toBe(second);
    expect(tracer.spans).toHaveLength(1);
  });

  it("fans finished spans out to an exporter", async () => {
    const exporter = new InMemorySpanExporter();
    const tracer = new Tracer({
      clock: fixedClock(),
      random: seededRandomSource(5),
      exporters: [exporter],
    });
    await tracer.observe("a", () => 1);
    await tracer.observe("b", () => 2);
    expect(exporter.spans).toHaveLength(2);
    exporter.reset();
    expect(exporter.spans).toHaveLength(0);
  });

  it("groups spans into traces and resets", async () => {
    const tracer = new Tracer({ clock: fixedClock(), random: seededRandomSource(6) });
    const a = tracer.startSpan("a");
    await a.end();
    const b = tracer.startSpan("b");
    await b.end();
    expect(tracer.trace(a.traceId).spans).toHaveLength(1);
    expect(tracer.traces().length).toBeGreaterThanOrEqual(1);
    tracer.reset();
    expect(tracer.spans).toHaveLength(0);
  });

  it("records usage, model and a manual flush", async () => {
    const exporter = new InMemorySpanExporter();
    const tracer = new Tracer({ clock: fixedClock(), random: seededRandomSource(7) });
    const span = tracer.startSpan("llm", { kind: "llm" });
    span.setModel("gpt-mini", "openai").setUsage({ inputTokens: 5 });
    await span.end();
    await tracer.flush(exporter);
    expect(exporter.spans[0]?.model).toBe("gpt-mini");
    expect(exporter.spans[0]?.provider).toBe("openai");
    expect(exporter.spans[0]?.usage?.inputTokens).toBe(5);
  });

  it("uses the injected clock", async () => {
    const clock = vi.fn(fixedClock(500, 25));
    const tracer = new Tracer({ clock, random: seededRandomSource(8) });
    await tracer.observe("c", () => 1);
    expect(clock).toHaveBeenCalled();
    expect(tracer.spans[0]?.startTime).toBe(500);
  });
});
