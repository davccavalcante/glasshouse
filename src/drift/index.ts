/**
 * Incremental drift detection. Multi-agent behavior drifts slowly: latency
 * creeps up, a model starts costing more per call, an error rate climbs. These
 * detectors are streaming and O(1) per observation, so they run cheaply on a
 * live span feed. None of them keep the full history; they keep running
 * sufficient statistics, which is what makes them usable at production volume.
 */

import { clamp, roundTo } from "../numeric.js";
import type { Severity } from "../types.js";

export interface DriftVerdict {
  readonly drifted: boolean;
  readonly statistic: number;
  readonly threshold: number;
  readonly value: number;
  readonly baselineMean: number;
  readonly severity: Severity;
}

/** Welford's online algorithm for running mean and variance. */
export class RunningStats {
  private n = 0;
  private runningMean = 0;
  private m2 = 0;

  push(value: number): void {
    this.n += 1;
    const delta = value - this.runningMean;
    this.runningMean += delta / this.n;
    this.m2 += delta * (value - this.runningMean);
  }

  get count(): number {
    return this.n;
  }

  get mean(): number {
    return this.runningMean;
  }

  /** Population variance. */
  get variance(): number {
    return this.n > 0 ? this.m2 / this.n : 0;
  }

  /** Sample variance (Bessel-corrected). */
  get sampleVariance(): number {
    return this.n > 1 ? this.m2 / (this.n - 1) : 0;
  }

  get std(): number {
    return Math.sqrt(this.variance);
  }

  /** Standard score of a value against the running distribution. */
  zScore(value: number): number {
    const std = this.std;
    return std === 0 ? 0 : (value - this.runningMean) / std;
  }

  snapshot(): { count: number; mean: number; variance: number; std: number } {
    return { count: this.n, mean: this.runningMean, variance: this.variance, std: this.std };
  }

  reset(): void {
    this.n = 0;
    this.runningMean = 0;
    this.m2 = 0;
  }
}

function severityFromZ(absZ: number, threshold: number): Severity {
  if (absZ >= threshold * 1.8) {
    return "critical";
  }
  if (absZ >= threshold * 1.4) {
    return "high";
  }
  if (absZ >= threshold * 1.15) {
    return "medium";
  }
  if (absZ >= threshold) {
    return "low";
  }
  return "info";
}

export interface ZScoreDriftOptions {
  /** Absolute z-score above which an observation counts as drift. Default 3. */
  readonly threshold?: number;
  /** Observations to accumulate before any verdict can be `drifted`. Default 20. */
  readonly warmup?: number;
}

/**
 * Flags an observation as drift when its z-score against the running baseline
 * exceeds a threshold. Warms up on the first `warmup` observations so a tiny,
 * noisy baseline does not raise false positives.
 */
export class ZScoreDriftDetector {
  private readonly stats = new RunningStats();
  private readonly threshold: number;
  private readonly warmup: number;

  constructor(options: ZScoreDriftOptions = {}) {
    this.threshold = options.threshold ?? 3;
    this.warmup = options.warmup ?? 20;
  }

  observe(value: number): DriftVerdict {
    const baselineMean = this.stats.mean;
    const z = this.stats.count > 0 ? this.stats.zScore(value) : 0;
    const absZ = Math.abs(z);
    const ready = this.stats.count >= this.warmup;
    const drifted = ready && absZ >= this.threshold;
    this.stats.push(value);
    return {
      drifted,
      statistic: roundTo(absZ, 6),
      threshold: this.threshold,
      value,
      baselineMean: roundTo(baselineMean, 6),
      severity: ready ? severityFromZ(absZ, this.threshold) : "info",
    };
  }

  get baseline(): RunningStats {
    return this.stats;
  }

  reset(): void {
    this.stats.reset();
  }
}

export interface EwmaDriftOptions {
  /** Smoothing factor in (0, 1]. Higher reacts faster. Default 0.3. */
  readonly alpha?: number;
  /** Absolute deviation from the EWMA that counts as drift. Default 0.5. */
  readonly threshold?: number;
}

export interface EwmaVerdict {
  readonly ewma: number;
  readonly deviation: number;
  readonly drifted: boolean;
}

/** Exponentially weighted moving average with a deviation alarm. */
export class EwmaDetector {
  private readonly alpha: number;
  private readonly threshold: number;
  private current: number | undefined;

  constructor(options: EwmaDriftOptions = {}) {
    this.alpha = clamp(options.alpha ?? 0.3, Number.EPSILON, 1);
    this.threshold = options.threshold ?? 0.5;
  }

  observe(value: number): EwmaVerdict {
    if (this.current === undefined) {
      this.current = value;
      return { ewma: value, deviation: 0, drifted: false };
    }
    const deviation = value - this.current;
    this.current = this.alpha * value + (1 - this.alpha) * this.current;
    return {
      ewma: roundTo(this.current, 6),
      deviation: roundTo(deviation, 6),
      drifted: Math.abs(deviation) >= this.threshold,
    };
  }

  get value(): number | undefined {
    return this.current;
  }
}

export interface PageHinkleyOptions {
  /** Magnitude of change considered acceptable. Default 0.005. */
  readonly delta?: number;
  /** Detection threshold for the cumulative statistic. Default 50. */
  readonly lambda?: number;
}

export interface PageHinkleyVerdict {
  readonly drifted: boolean;
  readonly statistic: number;
  readonly mean: number;
}

/**
 * The Page-Hinkley test: a classic sequential change-point detector for the mean
 * of a stream. It accumulates the deviation of each observation from the running
 * mean and alarms when that cumulative sum strays past `lambda`.
 */
export class PageHinkleyDetector {
  private readonly delta: number;
  private readonly lambda: number;
  private n = 0;
  private runningMean = 0;
  private cumulative = 0;
  private minCumulative = 0;

  constructor(options: PageHinkleyOptions = {}) {
    this.delta = options.delta ?? 0.005;
    this.lambda = options.lambda ?? 50;
  }

  observe(value: number): PageHinkleyVerdict {
    this.n += 1;
    this.runningMean += (value - this.runningMean) / this.n;
    this.cumulative += value - this.runningMean - this.delta;
    if (this.cumulative < this.minCumulative) {
      this.minCumulative = this.cumulative;
    }
    const statistic = this.cumulative - this.minCumulative;
    return {
      drifted: statistic > this.lambda,
      statistic: roundTo(statistic, 6),
      mean: roundTo(this.runningMean, 6),
    };
  }

  reset(): void {
    this.n = 0;
    this.runningMean = 0;
    this.cumulative = 0;
    this.minCumulative = 0;
  }
}

/**
 * Population Stability Index between an expected and an actual distribution over
 * the same buckets. PSI under 0.1 is stable, 0.1 to 0.25 is moderate drift, and
 * above 0.25 is significant drift. Buckets are matched by key; a zero in either
 * distribution is floored to a small epsilon so the logarithm stays finite.
 */
export function populationStabilityIndex(
  expected: Readonly<Record<string, number>>,
  actual: Readonly<Record<string, number>>,
): number {
  const keys = new Set([...Object.keys(expected), ...Object.keys(actual)]);
  const expectedTotal = sumValues(expected);
  const actualTotal = sumValues(actual);
  if (expectedTotal === 0 || actualTotal === 0) {
    return 0;
  }
  const epsilon = 1e-6;
  let psi = 0;
  for (const key of keys) {
    const e = Math.max((expected[key] ?? 0) / expectedTotal, epsilon);
    const a = Math.max((actual[key] ?? 0) / actualTotal, epsilon);
    psi += (a - e) * Math.log(a / e);
  }
  return roundTo(psi, 6);
}

function sumValues(record: Readonly<Record<string, number>>): number {
  let total = 0;
  for (const key of Object.keys(record)) {
    total += record[key] ?? 0;
  }
  return total;
}

/** Classify a PSI value into a drift severity. */
export function psiSeverity(psi: number): Severity {
  if (psi >= 0.5) {
    return "critical";
  }
  if (psi >= 0.25) {
    return "high";
  }
  if (psi >= 0.1) {
    return "medium";
  }
  if (psi >= 0.05) {
    return "low";
  }
  return "info";
}
