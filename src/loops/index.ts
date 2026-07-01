/**
 * Loop detection. A multi-agent swarm fails quietly when it spins: the same
 * agent redoes the same step, or two agents bounce a task back and forth without
 * progress. These are runtime loops (wasted work), distinct from the structural
 * parent cycles the span module rejects. This module finds repeated work and
 * ping-pong exchanges in the order spans actually ran.
 */

import type { Severity, Span } from "../types.js";

export type LoopKind = "repeat" | "pingpong";

export interface LoopFinding {
  readonly kind: LoopKind;
  readonly signature: string;
  readonly agents: readonly string[];
  readonly spanIds: readonly string[];
  readonly occurrences: number;
  readonly severity: Severity;
}

export interface LoopOptions {
  /** Minimum consecutive repeats to count as a loop. Defaults to 3. */
  readonly repeatThreshold?: number;
  /** Minimum ping-pong exchanges (A->B->A) to report. Defaults to 2. */
  readonly pingPongThreshold?: number;
  /** Override the per-span signature used to decide "same work". */
  readonly signature?: (span: Span) => string;
}

function defaultSignature(span: Span): string {
  return `${span.agentId ?? "(none)"}::${span.kind}::${span.name}`;
}

function severityForCount(count: number): Severity {
  if (count >= 10) {
    return "critical";
  }
  if (count >= 6) {
    return "high";
  }
  if (count >= 4) {
    return "medium";
  }
  return "low";
}

/** Detect runtime loops in a set of spans, ordered by start time. */
export function detectLoops(spans: readonly Span[], options: LoopOptions = {}): LoopFinding[] {
  const repeatThreshold = options.repeatThreshold ?? 3;
  const pingPongThreshold = options.pingPongThreshold ?? 2;
  const signatureOf = options.signature ?? defaultSignature;
  // Stable sort by start time only: when timestamps tie (rapid loops can land
  // in the same millisecond), insertion order is preserved, which is the true
  // execution order. A spanId tiebreak would scatter same-ms spans and hide a
  // genuine consecutive-repeat loop.
  const ordered = [...spans].sort((a, b) => a.startTime - b.startTime);

  const findings: LoopFinding[] = [];
  findings.push(...detectRepeats(ordered, repeatThreshold, signatureOf));
  findings.push(...detectPingPong(ordered, pingPongThreshold));
  return findings;
}

function detectRepeats(
  ordered: readonly Span[],
  threshold: number,
  signatureOf: (span: Span) => string,
): LoopFinding[] {
  const findings: LoopFinding[] = [];
  let runSignature: string | undefined;
  let runSpans: Span[] = [];

  const flush = (): void => {
    if (runSignature !== undefined && runSpans.length >= threshold) {
      const agents = [...new Set(runSpans.map((span) => span.agentId ?? "(none)"))];
      findings.push({
        kind: "repeat",
        signature: runSignature,
        agents,
        spanIds: runSpans.map((span) => span.spanId),
        occurrences: runSpans.length,
        severity: severityForCount(runSpans.length),
      });
    }
  };

  for (const span of ordered) {
    const signature = signatureOf(span);
    if (signature === runSignature) {
      runSpans.push(span);
    } else {
      flush();
      runSignature = signature;
      runSpans = [span];
    }
  }
  flush();
  return findings;
}

function detectPingPong(ordered: readonly Span[], threshold: number): LoopFinding[] {
  const sequence = ordered
    .map((span) => ({
      agent: span.agentId as string | undefined,
      spanId: span.spanId as string,
    }))
    .filter((entry): entry is { agent: string; spanId: string } => entry.agent !== undefined);

  const findings: LoopFinding[] = [];
  let i = 0;
  while (i < sequence.length) {
    const first = sequence[i];
    const second = sequence[i + 1];
    if (!first || !second || first.agent === second.agent) {
      i += 1;
      continue;
    }
    const a = first.agent;
    const b = second.agent;
    const run = [first, second];
    let j = i + 2;
    while (j < sequence.length) {
      const expected = run.length % 2 === 0 ? a : b;
      const entry = sequence[j];
      if (entry && entry.agent === expected) {
        run.push(entry);
        j += 1;
      } else {
        break;
      }
    }
    const exchanges = Math.floor(run.length / 2);
    if (exchanges >= threshold) {
      findings.push({
        kind: "pingpong",
        signature: `${a}<->${b}`,
        agents: [a, b],
        spanIds: run.map((entry) => entry.spanId),
        occurrences: exchanges,
        severity: severityForCount(exchanges),
      });
      i = j;
    } else {
      i += 1;
    }
  }
  return findings;
}
