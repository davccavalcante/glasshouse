/**
 * Sampling keeps trace volume affordable without losing the traces that matter.
 * Head sampling decides per trace up front and deterministically (every span of
 * a trace shares the trace's fate), so a sampled trace is never half-recorded.
 * Tail sampling looks at a finished trace and keeps it if anything went wrong or
 * ran slow, which is the policy you actually want in production: cheap on the
 * happy path, complete on the failures.
 */

import { clamp } from "../numeric.js";
import type { RandomSource, Span } from "../types.js";

export interface SamplingDecision {
  readonly sampled: boolean;
  readonly reason: string;
}

export interface Sampler {
  decide(span: Span): SamplingDecision;
}

/** Map the leading bytes of a trace id to a stable fraction in [0, 1). */
function traceFraction(traceId: string): number {
  const hex = traceId.slice(0, 8) || "0";
  const value = Number.parseInt(hex, 16);
  return Number.isNaN(value) ? 0 : value / 0x1_0000_0000;
}

/** Keeps a deterministic fraction of traces, by trace id. */
export class RatioSampler implements Sampler {
  private readonly ratio: number;

  constructor(ratio: number) {
    this.ratio = clamp(ratio, 0, 1);
  }

  decide(span: Span): SamplingDecision {
    if (this.ratio >= 1) {
      return { sampled: true, reason: "ratio=1" };
    }
    if (this.ratio <= 0) {
      return { sampled: false, reason: "ratio=0" };
    }
    const sampled = traceFraction(span.traceId) < this.ratio;
    return { sampled, reason: `ratio=${this.ratio}` };
  }
}

export class AlwaysSampler implements Sampler {
  decide(_span: Span): SamplingDecision {
    return { sampled: true, reason: "always" };
  }
}

export class NeverSampler implements Sampler {
  decide(_span: Span): SamplingDecision {
    return { sampled: false, reason: "never" };
  }
}

/**
 * A token-bucket rate limiter over span start times. Keeps up to `perSecond`
 * spans in any one-second window; the rest are dropped. Useful as a hard ceiling
 * in front of a more nuanced sampler.
 */
export class RateLimitSampler implements Sampler {
  private readonly perSecond: number;
  private windowStart = -1;
  private countInWindow = 0;

  constructor(perSecond: number) {
    this.perSecond = Math.max(0, Math.floor(perSecond));
  }

  decide(span: Span): SamplingDecision {
    const windowIndex = Math.floor(span.startTime / 1000);
    if (windowIndex !== this.windowStart) {
      this.windowStart = windowIndex;
      this.countInWindow = 0;
    }
    if (this.countInWindow < this.perSecond) {
      this.countInWindow += 1;
      return { sampled: true, reason: `under ${this.perSecond}/s` };
    }
    return { sampled: false, reason: `over ${this.perSecond}/s` };
  }
}

export interface TailSampleOptions {
  /** Keep a whole trace if any of its spans failed. Default true. */
  readonly keepOnError?: boolean;
  /** Keep a whole trace if any span ran at least this many ms. Default Infinity. */
  readonly keepSlowerThanMs?: number;
  /** Otherwise keep this deterministic fraction of traces. Default 0. */
  readonly ratio?: number;
}

/**
 * Tail sampling over a set of finished spans. Groups spans by trace, then keeps
 * a trace whole if it errored, if it was slow, or if it falls inside the
 * baseline ratio. Returns the spans of the kept traces.
 */
export function tailSample(spans: readonly Span[], options: TailSampleOptions = {}): Span[] {
  const keepOnError = options.keepOnError ?? true;
  const slowMs = options.keepSlowerThanMs ?? Number.POSITIVE_INFINITY;
  const ratioSampler = new RatioSampler(options.ratio ?? 0);

  const byTrace = new Map<string, Span[]>();
  for (const span of spans) {
    const bucket = byTrace.get(span.traceId);
    if (bucket) {
      bucket.push(span);
    } else {
      byTrace.set(span.traceId, [span]);
    }
  }

  const kept: Span[] = [];
  for (const traceSpans of byTrace.values()) {
    const hasError = keepOnError && traceSpans.some((span) => span.status.code === "error");
    const isSlow = traceSpans.some((span) => span.durationMs >= slowMs);
    const head = traceSpans[0];
    const inRatio = head !== undefined && ratioSampler.decide(head).sampled;
    if (hasError || isSlow || inRatio) {
      kept.push(...traceSpans);
    }
  }
  return kept;
}

/** A deterministic, seedable sampler decision for a single probability. */
export function bernoulli(probability: number, random: RandomSource): boolean {
  const p = clamp(probability, 0, 1);
  if (p >= 1) {
    return true;
  }
  if (p <= 0) {
    return false;
  }
  const bytes = random(4);
  const value =
    ((bytes[0] as number) << 24) |
    ((bytes[1] as number) << 16) |
    ((bytes[2] as number) << 8) |
    (bytes[3] as number);
  return (value >>> 0) / 0x1_0000_0000 < p;
}
