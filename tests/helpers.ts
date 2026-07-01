import { asSpanId, asTraceId, seededRandomSource } from "../src/ids.js";
import { createSpan } from "../src/span/index.js";
import type { Span, SpanId, SpanInput, TraceId } from "../src/types.js";

export const TRACE_A: TraceId = asTraceId("a".repeat(32));
export const TRACE_B: TraceId = asTraceId("b".repeat(32));

/** A deterministic 16-hex span id from a small integer. */
export function sid(n: number): SpanId {
  return asSpanId(n.toString(16).padStart(16, "0"));
}

let counter = 0;

/** Build a finished span with sensible defaults; override any field. */
export function makeSpan(partial: Partial<SpanInput> & { name: string }): Promise<Span> {
  counter += 1;
  const startTime = partial.startTime ?? 1000 + counter;
  const input: SpanInput = {
    ...partial,
    traceId: partial.traceId ?? TRACE_A,
    startTime,
    endTime: partial.endTime ?? startTime + 5,
  };
  return createSpan(input, seededRandomSource(counter + 1));
}
