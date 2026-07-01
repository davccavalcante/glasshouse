import { describe, expect, it } from "vitest";
import { clamp, mean, quantile, roundTo, standardDeviation, sum } from "../src/numeric.js";

describe("numeric helpers", () => {
  it("clamps into range and rejects inverted bounds", () => {
    expect(clamp(5, 0, 10)).toBe(5);
    expect(clamp(-1, 0, 10)).toBe(0);
    expect(clamp(11, 0, 10)).toBe(10);
    expect(() => clamp(1, 10, 0)).toThrow(RangeError);
  });

  it("rounds and normalizes negative zero", () => {
    expect(roundTo(1.23456, 2)).toBe(1.23);
    expect(roundTo(-0.0000001, 4)).toBe(0);
    expect(Object.is(roundTo(-0.0000001, 4), -0)).toBe(false);
  });

  it("computes mean, sum and standard deviation", () => {
    expect(mean([])).toBe(0);
    expect(mean([2, 4, 6])).toBe(4);
    expect(sum([1, 2, 3])).toBe(6);
    expect(standardDeviation([4])).toBe(0);
    expect(standardDeviation([2, 4, 6])).toBeCloseTo(1.632993, 5);
  });

  it("computes interpolated quantiles", () => {
    expect(quantile([], 0.5)).toBe(0);
    expect(quantile([1, 2, 3, 4], 0)).toBe(1);
    expect(quantile([1, 2, 3, 4], 1)).toBe(4);
    expect(quantile([1, 2, 3, 4], 0.5)).toBeCloseTo(2.5, 6);
  });
});
