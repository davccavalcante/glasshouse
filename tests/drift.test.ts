import { describe, expect, it } from "vitest";
import {
  EwmaDetector,
  PageHinkleyDetector,
  populationStabilityIndex,
  psiSeverity,
  RunningStats,
  ZScoreDriftDetector,
} from "../src/drift/index.js";

describe("RunningStats", () => {
  it("tracks mean, variance and z-score online", () => {
    const stats = new RunningStats();
    for (const value of [2, 4, 6, 8, 10]) {
      stats.push(value);
    }
    expect(stats.count).toBe(5);
    expect(stats.mean).toBe(6);
    expect(stats.variance).toBeCloseTo(8, 6);
    expect(stats.zScore(6)).toBe(0);
    expect(stats.zScore(stats.mean + stats.std)).toBeCloseTo(1, 6);
    stats.reset();
    expect(stats.count).toBe(0);
  });
});

describe("ZScoreDriftDetector", () => {
  it("warms up before flagging drift", () => {
    const detector = new ZScoreDriftDetector({ threshold: 3, warmup: 5 });
    let drifted = false;
    for (const value of [8, 9, 10, 11, 12]) {
      drifted = detector.observe(value).drifted || drifted;
    }
    expect(drifted).toBe(false);
    const verdict = detector.observe(1000);
    expect(verdict.drifted).toBe(true);
    expect(verdict.severity).toBe("critical");
  });

  it("treats steady values as no drift", () => {
    const detector = new ZScoreDriftDetector({ threshold: 3, warmup: 3 });
    for (let i = 0; i < 10; i += 1) {
      detector.observe(5 + (i % 2 === 0 ? 0.01 : -0.01));
    }
    expect(detector.observe(5).drifted).toBe(false);
  });
});

describe("EwmaDetector", () => {
  it("alarms on a large deviation", () => {
    const detector = new EwmaDetector({ alpha: 0.5, threshold: 2 });
    detector.observe(10);
    detector.observe(10);
    const verdict = detector.observe(50);
    expect(verdict.drifted).toBe(true);
    expect(verdict.ewma).toBeGreaterThan(10);
  });
});

describe("PageHinkleyDetector", () => {
  it("detects a sustained mean shift", () => {
    const detector = new PageHinkleyDetector({ delta: 0.01, lambda: 5 });
    let drifted = false;
    for (let i = 0; i < 30; i += 1) {
      drifted = detector.observe(1).drifted || drifted;
    }
    expect(drifted).toBe(false);
    for (let i = 0; i < 50; i += 1) {
      drifted = detector.observe(20).drifted || drifted;
    }
    expect(drifted).toBe(true);
    detector.reset();
    expect(detector.observe(1).drifted).toBe(false);
  });
});

describe("populationStabilityIndex", () => {
  it("is near zero for identical distributions", () => {
    const dist = { a: 50, b: 30, c: 20 };
    expect(populationStabilityIndex(dist, dist)).toBeCloseTo(0, 6);
    expect(psiSeverity(0)).toBe("info");
  });

  it("grows for a shifted distribution", () => {
    const expected = { a: 80, b: 15, c: 5 };
    const actual = { a: 20, b: 30, c: 50 };
    const psi = populationStabilityIndex(expected, actual);
    expect(psi).toBeGreaterThan(0.25);
    expect(psiSeverity(psi)).toMatch(/high|critical/);
  });

  it("returns zero for empty distributions", () => {
    expect(populationStabilityIndex({}, {})).toBe(0);
  });
});
