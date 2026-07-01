/**
 * The shared vocabulary of Glasshouse: branded identifiers, the span model, and
 * the small set of enumerations every module agrees on. Span fields are aligned
 * with the OpenTelemetry GenAI semantic conventions (trace and span ids, status,
 * attributes, events, token usage) so a Glasshouse trace maps cleanly to OTLP.
 */

/** A 128-bit trace id as 32 lowercase hex characters (OpenTelemetry shape). */
export type TraceId = string & { readonly __brand: "TraceId" };

/** A 64-bit span id as 16 lowercase hex characters (OpenTelemetry shape). */
export type SpanId = string & { readonly __brand: "SpanId" };

/** A logical agent or model identity inside the swarm. */
export type AgentId = string & { readonly __brand: "AgentId" };

/** Epoch milliseconds. A `Clock` returns this; it is injectable for determinism. */
export type Clock = () => number;

/** A source of random bytes; defaults to Web Crypto, injectable for determinism. */
export type RandomSource = (length: number) => Uint8Array;

/**
 * The kind of work a span represents. The hierarchy mirrors a multi-agent turn:
 * an `agent` span contains `reasoning`, `llm`, `tool`, `memory`, `state`,
 * `decision`, `verification` and `handoff` children.
 */
export type SpanKind =
  | "agent"
  | "reasoning"
  | "llm"
  | "tool"
  | "memory"
  | "state"
  | "decision"
  | "verification"
  | "handoff"
  | "custom";

export const SPAN_KINDS: readonly SpanKind[] = [
  "agent",
  "reasoning",
  "llm",
  "tool",
  "memory",
  "state",
  "decision",
  "verification",
  "handoff",
  "custom",
];

/** OpenTelemetry-style status code for a finished span. */
export type SpanStatusCode = "unset" | "ok" | "error";

export interface SpanStatus {
  readonly code: SpanStatusCode;
  readonly message?: string;
}

/** A scalar attribute value; arrays of scalars are also allowed (OTel shape). */
export type AttributeScalar = string | number | boolean;
export type AttributeValue = AttributeScalar | readonly AttributeScalar[];
export type Attributes = Readonly<Record<string, AttributeValue>>;

/** A point-in-time event attached to a span (for example a tool result). */
export interface SpanEvent {
  readonly name: string;
  readonly timestamp: number;
  readonly attributes: Attributes;
}

/** Token accounting and cost for a model call. */
export interface TokenUsage {
  readonly inputTokens?: number;
  readonly outputTokens?: number;
  readonly totalTokens?: number;
  readonly costUsd?: number;
}

/** Severity tiers shared by drift verdicts, attribution and alert routing. */
export type Severity = "info" | "low" | "medium" | "high" | "critical";

export const SEVERITIES: readonly Severity[] = ["info", "low", "medium", "high", "critical"];

/** Numeric rank of a severity, useful for thresholding and comparison. */
export const SEVERITY_RANK: Readonly<Record<Severity, number>> = {
  info: 0,
  low: 1,
  medium: 2,
  high: 3,
  critical: 4,
};

/**
 * A finished, immutable span. `hash` is the SHA-256 of the span's canonical
 * content, which makes a span tamper-evident on its own and lets the audit
 * chain link spans together.
 */
export interface Span {
  readonly traceId: TraceId;
  readonly spanId: SpanId;
  readonly parentSpanId?: SpanId;
  readonly name: string;
  readonly kind: SpanKind;
  readonly agentId?: AgentId;
  readonly model?: string;
  readonly provider?: string;
  readonly startTime: number;
  readonly endTime: number;
  readonly durationMs: number;
  readonly status: SpanStatus;
  readonly attributes: Attributes;
  readonly events: readonly SpanEvent[];
  readonly usage?: TokenUsage;
  readonly hash: string;
}

/** The input accepted when building a span directly (id is generated if absent). */
export interface SpanInput {
  readonly traceId: TraceId;
  readonly spanId?: SpanId;
  readonly parentSpanId?: SpanId;
  readonly name: string;
  readonly kind?: SpanKind;
  readonly agentId?: string;
  readonly model?: string;
  readonly provider?: string;
  readonly startTime: number;
  readonly endTime: number;
  readonly status?: SpanStatus;
  readonly attributes?: Attributes;
  readonly events?: readonly SpanEvent[];
  readonly usage?: TokenUsage;
}

/** A trace is the set of spans that share a trace id. */
export interface Trace {
  readonly traceId: TraceId;
  readonly spans: readonly Span[];
}
