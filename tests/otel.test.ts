import { describe, expect, it } from "vitest";
import {
  fromOtlpSpan,
  GEN_AI,
  genAiAttributes,
  toOtlpExport,
  toOtlpSpan,
} from "../src/otel/index.js";
import { makeSpan, sid } from "./helpers.js";

describe("otel mapping", () => {
  it("derives gen_ai attributes from a span", async () => {
    const span = await makeSpan({
      name: "chat",
      kind: "llm",
      model: "gpt-mini",
      provider: "openai",
      agentId: "researcher",
      usage: { inputTokens: 100, outputTokens: 40, costUsd: 0.003 },
    });
    const attrs = genAiAttributes(span);
    expect(attrs[GEN_AI.REQUEST_MODEL]).toBe("gpt-mini");
    expect(attrs[GEN_AI.SYSTEM]).toBe("openai");
    expect(attrs[GEN_AI.USAGE_INPUT_TOKENS]).toBe(100);
    expect(attrs[GEN_AI.AGENT_ID]).toBe("researcher");
  });

  it("converts a span to OTLP shape", async () => {
    const span = await makeSpan({ name: "tool", kind: "tool", startTime: 1000, endTime: 1500 });
    const otlp = toOtlpSpan(span);
    expect(otlp.traceId).toBe(span.traceId);
    expect(otlp.startTimeUnixNano).toBe("1000000000");
    expect(otlp.endTimeUnixNano).toBe("1500000000");
    expect(otlp.kind).toBe(3);
  });

  it("round-trips a span through OTLP", async () => {
    const span = await makeSpan({
      name: "chat",
      spanId: sid(1),
      kind: "llm",
      model: "claude-mini",
      provider: "anthropic",
      agentId: "writer",
      attributes: { "custom.flag": true, "custom.count": 3 },
      usage: { inputTokens: 10, outputTokens: 7, totalTokens: 17, costUsd: 0.001 },
    });
    const restored = await fromOtlpSpan(toOtlpSpan(span));
    expect(restored.model).toBe("claude-mini");
    expect(restored.provider).toBe("anthropic");
    expect(restored.agentId).toBe("writer");
    expect(restored.kind).toBe("llm");
    expect(restored.usage).toEqual({
      inputTokens: 10,
      outputTokens: 7,
      totalTokens: 17,
      costUsd: 0.001,
    });
    expect(restored.attributes["custom.flag"]).toBe(true);
    expect(restored.attributes["custom.count"]).toBe(3);
  });

  it("wraps spans in an OTLP export envelope", async () => {
    const span = await makeSpan({ name: "x" });
    const envelope = toOtlpExport([span], { serviceName: "swarm" });
    const resource = envelope.resourceSpans[0];
    expect(resource?.scopeSpans[0]?.scope.name).toBe("@takk/glasshouse");
    expect(resource?.scopeSpans[0]?.spans).toHaveLength(1);
    const serviceName = resource?.resource.attributes.find((a) => a.key === "service.name");
    expect(serviceName?.value.stringValue).toBe("swarm");
  });

  it("rejects a malformed OTLP trace id", async () => {
    const span = await makeSpan({ name: "x" });
    const otlp = { ...toOtlpSpan(span), traceId: "short" };
    await expect(fromOtlpSpan(otlp)).rejects.toThrow(/traceId/);
  });
});
