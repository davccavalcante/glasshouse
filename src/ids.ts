/**
 * Trace and span id generation and validation, in the OpenTelemetry shape: a
 * trace id is 16 random bytes (32 hex chars) and a span id is 8 random bytes
 * (16 hex chars). The random source is injectable so tests can be deterministic.
 */

import { GlasshouseError } from "./errors.js";
import type { AgentId, RandomSource, SpanId, TraceId } from "./types.js";
import { bytesToHex, randomBytes } from "./webcrypto.js";

const TRACE_ID_HEX_LENGTH = 32;
const SPAN_ID_HEX_LENGTH = 16;
const TRACE_ID_RE = /^[0-9a-f]{32}$/;
const SPAN_ID_RE = /^[0-9a-f]{16}$/;

/** Generate a fresh, random trace id. */
export function generateTraceId(random: RandomSource = randomBytes): TraceId {
  const hex = bytesToHex(random(TRACE_ID_HEX_LENGTH / 2));
  return hex as TraceId;
}

/** Generate a fresh, random span id. */
export function generateSpanId(random: RandomSource = randomBytes): SpanId {
  const hex = bytesToHex(random(SPAN_ID_HEX_LENGTH / 2));
  return hex as SpanId;
}

export function isValidTraceId(value: string): value is TraceId {
  return TRACE_ID_RE.test(value);
}

export function isValidSpanId(value: string): value is SpanId {
  return SPAN_ID_RE.test(value);
}

/** Validate and brand a trace id, throwing on a malformed value. */
export function asTraceId(value: string): TraceId {
  if (!isValidTraceId(value)) {
    throw new GlasshouseError(
      "invalid_trace_id",
      `Trace id must be ${TRACE_ID_HEX_LENGTH} lowercase hex characters.`,
      { value },
    );
  }
  return value;
}

/** Validate and brand a span id, throwing on a malformed value. */
export function asSpanId(value: string): SpanId {
  if (!isValidSpanId(value)) {
    throw new GlasshouseError(
      "invalid_span_id",
      `Span id must be ${SPAN_ID_HEX_LENGTH} lowercase hex characters.`,
      { value },
    );
  }
  return value;
}

/** Brand a free-form string as an agent id, rejecting only the empty string. */
export function asAgentId(value: string): AgentId {
  if (value.length === 0) {
    throw new GlasshouseError("invalid_input", "Agent id must not be empty.");
  }
  return value as AgentId;
}

/**
 * A deterministic random source seeded by a counter, for tests and reproducible
 * fixtures. It is NOT cryptographically secure and must never be used in
 * production tracing; it exists so a generated id is stable across runs.
 */
export function seededRandomSource(seed: number): RandomSource {
  let state = seed >>> 0;
  return (length: number): Uint8Array => {
    const out = new Uint8Array(length);
    for (let i = 0; i < length; i += 1) {
      state = (state * 1664525 + 1013904223) >>> 0;
      out[i] = (state >>> 24) & 0xff;
    }
    return out;
  };
}
