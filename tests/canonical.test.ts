import { describe, expect, it } from "vitest";
import { canonicalStringify } from "../src/canonical.js";

describe("canonicalStringify", () => {
  it("sorts object keys at every depth", () => {
    const a = canonicalStringify({ b: 1, a: { d: 2, c: 3 } });
    const b = canonicalStringify({ a: { c: 3, d: 2 }, b: 1 });
    expect(a).toBe(b);
    expect(a).toBe('{"a":{"c":3,"d":2},"b":1}');
  });

  it("encodes primitives and arrays", () => {
    expect(canonicalStringify(null)).toBe("null");
    expect(canonicalStringify(true)).toBe("true");
    expect(canonicalStringify("x")).toBe('"x"');
    expect(canonicalStringify([3, 1, 2])).toBe("[3,1,2]");
  });

  it("omits undefined object properties", () => {
    expect(canonicalStringify({ a: undefined, b: 2 })).toBe('{"b":2}');
  });

  it("rejects non-finite numbers", () => {
    expect(() => canonicalStringify(Number.NaN)).toThrow(/non-finite/);
    expect(() => canonicalStringify(Number.POSITIVE_INFINITY)).toThrow(/non-finite/);
  });

  it("rejects bigint and functions", () => {
    expect(() => canonicalStringify(1n)).toThrow(/bigint/);
    expect(() => canonicalStringify(() => 1)).toThrow(/canonicalize/);
  });
});
