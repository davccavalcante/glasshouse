/**
 * Small, dependency-free numeric helpers shared across the drift, attribution
 * and graph modules. Everything here is pure and deterministic.
 */

/** Clamp `value` into the inclusive range [min, max]. */
export function clamp(value: number, min: number, max: number): number {
  if (min > max) {
    throw new RangeError(`clamp: min (${min}) must not exceed max (${max}).`);
  }
  return value < min ? min : value > max ? max : value;
}

/** Round to a fixed number of decimal places, avoiding -0 and float dust. */
export function roundTo(value: number, decimals: number): number {
  if (!Number.isFinite(value)) {
    return value;
  }
  const factor = 10 ** decimals;
  const rounded = Math.round((value + Number.EPSILON) * factor) / factor;
  return Object.is(rounded, -0) ? 0 : rounded;
}

/** Arithmetic mean of a non-empty list; returns 0 for an empty list. */
export function mean(values: readonly number[]): number {
  if (values.length === 0) {
    return 0;
  }
  let total = 0;
  for (const value of values) {
    total += value;
  }
  return total / values.length;
}

/** Population standard deviation; returns 0 for fewer than two values. */
export function standardDeviation(values: readonly number[]): number {
  if (values.length < 2) {
    return 0;
  }
  const avg = mean(values);
  let sumSquares = 0;
  for (const value of values) {
    const delta = value - avg;
    sumSquares += delta * delta;
  }
  return Math.sqrt(sumSquares / values.length);
}

/** Sum of a list. */
export function sum(values: readonly number[]): number {
  let total = 0;
  for (const value of values) {
    total += value;
  }
  return total;
}

/**
 * Linear-interpolated quantile of a copy-sorted list. `q` is clamped to
 * [0, 1]. Returns 0 for an empty list.
 */
export function quantile(values: readonly number[], q: number): number {
  if (values.length === 0) {
    return 0;
  }
  const sorted = [...values].sort((a, b) => a - b);
  const position = clamp(q, 0, 1) * (sorted.length - 1);
  const lower = Math.floor(position);
  const upper = Math.ceil(position);
  const lowerValue = sorted[lower] as number;
  if (lower === upper) {
    return lowerValue;
  }
  const upperValue = sorted[upper] as number;
  return lowerValue + (upperValue - lowerValue) * (position - lower);
}
