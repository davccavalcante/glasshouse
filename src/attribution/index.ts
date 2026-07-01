/**
 * Failure attribution. When a multi-agent run ends wrong, the hard question is
 * "who failed, and when". This module answers it heuristically: it finds the
 * error spans, distinguishes an origin failure (a leaf error that started the
 * cascade) from the downstream errors that merely inherited it, and ranks the
 * spans by how much blame each one carries. The result names a likely root
 * cause and the agent responsible.
 */

import { roundTo } from "../numeric.js";
import type { Span, SpanKind } from "../types.js";

export interface SpanBlame {
  readonly spanId: string;
  readonly agentId: string | undefined;
  readonly name: string;
  readonly kind: SpanKind;
  readonly score: number;
  readonly reason: string;
}

export interface RootCause {
  readonly spanId: string;
  readonly agentId: string | undefined;
  readonly name: string;
  readonly kind: SpanKind;
  readonly startTime: number;
  readonly message: string | undefined;
}

export interface FailureAttribution {
  readonly failed: boolean;
  readonly errorCount: number;
  readonly rootCause: RootCause | undefined;
  readonly culpritAgent: string | undefined;
  readonly propagation: readonly string[];
  readonly blames: readonly SpanBlame[];
}

function resolveAgent(span: Span, byId: Map<string, Span>): string | undefined {
  let current: Span | undefined = span;
  const guard = new Set<string>();
  while (current) {
    if (current.agentId !== undefined) {
      return current.agentId;
    }
    if (current.parentSpanId === undefined || guard.has(current.spanId)) {
      break;
    }
    guard.add(current.spanId);
    current = byId.get(current.parentSpanId);
  }
  return undefined;
}

/** True when `ancestor` is on the parent chain of `span`. */
function isDescendantOf(span: Span, ancestorId: string, byId: Map<string, Span>): boolean {
  let current = span.parentSpanId;
  const guard = new Set<string>();
  while (current !== undefined && !guard.has(current)) {
    if (current === ancestorId) {
      return true;
    }
    guard.add(current);
    current = byId.get(current)?.parentSpanId;
  }
  return false;
}

/** Attribute the failure of a trace to a likely root-cause span and agent. */
export function attributeFailure(spans: readonly Span[]): FailureAttribution {
  const byId = new Map<string, Span>();
  for (const span of spans) {
    byId.set(span.spanId, span);
  }
  const errors = spans
    .filter((span) => span.status.code === "error")
    .sort((a, b) => a.startTime - b.startTime || a.spanId.localeCompare(b.spanId));

  if (errors.length === 0) {
    return {
      failed: false,
      errorCount: 0,
      rootCause: undefined,
      culpritAgent: undefined,
      propagation: [],
      blames: [],
    };
  }

  const earliest = errors[0] as Span;

  const blames: SpanBlame[] = errors.map((span) => {
    const hasErrorDescendant = errors.some(
      (other) => other.spanId !== span.spanId && isDescendantOf(other, span.spanId, byId),
    );
    const isLeafError = !hasErrorDescendant;
    const isEarliest = span.spanId === earliest.spanId;

    let score = 0;
    const reasons: string[] = [];
    if (isLeafError) {
      score += 0.6;
      reasons.push("leaf failure with no failing child, likely the origin");
    } else {
      score += 0.1;
      reasons.push("failure cascaded up from a failing child");
    }
    if (isEarliest) {
      score += 0.4;
      reasons.push("earliest failure in the trace");
    }
    return {
      spanId: span.spanId,
      agentId: resolveAgent(span, byId),
      name: span.name,
      kind: span.kind,
      score: roundTo(Math.min(score, 1), 4),
      reason: reasons.join("; "),
    };
  });

  blames.sort((a, b) => b.score - a.score || a.spanId.localeCompare(b.spanId));

  const top = blames[0] as SpanBlame;
  const rootSpan = byId.get(top.spanId) as Span;

  return {
    failed: true,
    errorCount: errors.length,
    rootCause: {
      spanId: rootSpan.spanId,
      agentId: top.agentId,
      name: rootSpan.name,
      kind: rootSpan.kind,
      startTime: rootSpan.startTime,
      message: rootSpan.status.message,
    },
    culpritAgent: top.agentId,
    propagation: errors.map((span) => span.spanId),
    blames,
  };
}
