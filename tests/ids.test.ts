import { describe, expect, it } from "vitest";
import {
  asAgentId,
  asSpanId,
  asTraceId,
  generateSpanId,
  generateTraceId,
  isValidSpanId,
  isValidTraceId,
  seededRandomSource,
} from "../src/ids.js";

describe("ids", () => {
  it("generates OTel-shaped ids", () => {
    expect(generateTraceId()).toMatch(/^[0-9a-f]{32}$/);
    expect(generateSpanId()).toMatch(/^[0-9a-f]{16}$/);
  });

  it("is deterministic with a seeded source", () => {
    expect(generateTraceId(seededRandomSource(7))).toBe(generateTraceId(seededRandomSource(7)));
    expect(generateSpanId(seededRandomSource(1))).not.toBe(generateSpanId(seededRandomSource(2)));
  });

  it("validates and brands ids", () => {
    expect(isValidTraceId("a".repeat(32))).toBe(true);
    expect(isValidTraceId("a".repeat(31))).toBe(false);
    expect(isValidSpanId("b".repeat(16))).toBe(true);
    expect(isValidSpanId("XYZ")).toBe(false);
    expect(asTraceId("c".repeat(32))).toBe("c".repeat(32));
    expect(asSpanId("d".repeat(16))).toBe("d".repeat(16));
  });

  it("throws on malformed ids", () => {
    expect(() => asTraceId("nope")).toThrow(/Trace id/);
    expect(() => asSpanId("nope")).toThrow(/Span id/);
    expect(() => asAgentId("")).toThrow(/Agent id/);
    expect(asAgentId("triage")).toBe("triage");
  });
});
