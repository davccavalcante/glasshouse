/**
 * OpenTelemetry interoperability. A Glasshouse span maps cleanly to and from an
 * OTLP/JSON span, and the GenAI semantic-convention attributes (gen_ai.*) are
 * filled in from the span's model, provider and token usage. This is what lets a
 * Glasshouse trace flow into Langfuse, Arize, Datadog, or any OTLP collector,
 * and what lets spans those tools emit flow back into the Glasshouse model.
 */

import { invalidInput } from "../errors.js";
import { asSpanId, asTraceId } from "../ids.js";
import { createSpan } from "../span/index.js";
import type {
  AttributeScalar,
  Attributes,
  AttributeValue,
  RandomSource,
  Span,
  SpanInput,
  SpanKind,
} from "../types.js";

/** GenAI semantic-convention attribute keys (OpenTelemetry GenAI SIG). */
export const GEN_AI = {
  SYSTEM: "gen_ai.system",
  REQUEST_MODEL: "gen_ai.request.model",
  RESPONSE_MODEL: "gen_ai.response.model",
  USAGE_INPUT_TOKENS: "gen_ai.usage.input_tokens",
  USAGE_OUTPUT_TOKENS: "gen_ai.usage.output_tokens",
  USAGE_TOTAL_TOKENS: "gen_ai.usage.total_tokens",
  USAGE_COST: "gen_ai.usage.cost",
  AGENT_ID: "gen_ai.agent.id",
  OPERATION_NAME: "gen_ai.operation.name",
} as const;

/** Glasshouse-specific attribute key that round-trips the rich span kind. */
export const GLASSHOUSE_SPAN_KIND = "glasshouse.span.kind";

export interface OtlpAnyValue {
  stringValue?: string;
  boolValue?: boolean;
  intValue?: string;
  doubleValue?: number;
  arrayValue?: { values: OtlpAnyValue[] };
}

export interface OtlpKeyValue {
  key: string;
  value: OtlpAnyValue;
}

export interface OtlpEvent {
  name: string;
  timeUnixNano: string;
  attributes: OtlpKeyValue[];
}

export interface OtlpStatus {
  code: number;
  message?: string;
}

export interface OtlpSpan {
  traceId: string;
  spanId: string;
  parentSpanId?: string;
  name: string;
  kind: number;
  startTimeUnixNano: string;
  endTimeUnixNano: string;
  attributes: OtlpKeyValue[];
  events: OtlpEvent[];
  status: OtlpStatus;
}

export interface OtlpScopeSpans {
  scope: { name: string; version: string };
  spans: OtlpSpan[];
}

export interface OtlpResourceSpans {
  resource: { attributes: OtlpKeyValue[] };
  scopeSpans: OtlpScopeSpans[];
}

export interface OtlpExport {
  resourceSpans: OtlpResourceSpans[];
}

// OpenTelemetry SpanKind enum: 0 unspecified, 1 internal, 2 server, 3 client.
const OTEL_KIND_INTERNAL = 1;
const OTEL_KIND_SERVER = 2;
const OTEL_KIND_CLIENT = 3;

const MS_TO_NANO = 1_000_000;

function spanKindToOtel(kind: SpanKind): number {
  switch (kind) {
    case "agent":
      return OTEL_KIND_SERVER;
    case "llm":
    case "tool":
      return OTEL_KIND_CLIENT;
    default:
      return OTEL_KIND_INTERNAL;
  }
}

function statusToOtel(code: Span["status"]["code"]): number {
  return code === "ok" ? 1 : code === "error" ? 2 : 0;
}

function statusFromOtel(code: number): Span["status"]["code"] {
  return code === 1 ? "ok" : code === 2 ? "error" : "unset";
}

function encodeScalar(value: AttributeScalar): OtlpAnyValue {
  if (typeof value === "string") {
    return { stringValue: value };
  }
  if (typeof value === "boolean") {
    return { boolValue: value };
  }
  return Number.isInteger(value) ? { intValue: String(value) } : { doubleValue: value };
}

function encodeAttributeValue(value: AttributeValue): OtlpAnyValue {
  if (Array.isArray(value)) {
    return { arrayValue: { values: value.map(encodeScalar) } };
  }
  return encodeScalar(value as AttributeScalar);
}

function encodeAttributes(attributes: Attributes): OtlpKeyValue[] {
  return Object.keys(attributes)
    .sort()
    .map((key) => ({ key, value: encodeAttributeValue(attributes[key] as AttributeValue) }));
}

function decodeAnyValue(value: OtlpAnyValue): AttributeValue | undefined {
  if (value.stringValue !== undefined) {
    return value.stringValue;
  }
  if (value.boolValue !== undefined) {
    return value.boolValue;
  }
  if (value.intValue !== undefined) {
    return Number(value.intValue);
  }
  if (value.doubleValue !== undefined) {
    return value.doubleValue;
  }
  if (value.arrayValue) {
    const decoded = value.arrayValue.values
      .map(decodeAnyValue)
      .filter((item): item is AttributeScalar => item !== undefined && !Array.isArray(item));
    return decoded;
  }
  return undefined;
}

function decodeAttributes(attributes: OtlpKeyValue[]): Record<string, AttributeValue> {
  const out: Record<string, AttributeValue> = {};
  for (const entry of attributes) {
    const decoded = decodeAnyValue(entry.value);
    if (decoded !== undefined) {
      out[entry.key] = decoded;
    }
  }
  return out;
}

/** The gen_ai.* attributes derived from a span's model, provider and usage. */
export function genAiAttributes(span: Span): Attributes {
  const out: Record<string, AttributeValue> = {};
  if (span.provider !== undefined) {
    out[GEN_AI.SYSTEM] = span.provider;
  }
  if (span.model !== undefined) {
    out[GEN_AI.REQUEST_MODEL] = span.model;
  }
  if (span.agentId !== undefined) {
    out[GEN_AI.AGENT_ID] = span.agentId;
  }
  if (span.usage) {
    if (span.usage.inputTokens !== undefined) {
      out[GEN_AI.USAGE_INPUT_TOKENS] = span.usage.inputTokens;
    }
    if (span.usage.outputTokens !== undefined) {
      out[GEN_AI.USAGE_OUTPUT_TOKENS] = span.usage.outputTokens;
    }
    if (span.usage.totalTokens !== undefined) {
      out[GEN_AI.USAGE_TOTAL_TOKENS] = span.usage.totalTokens;
    }
    if (span.usage.costUsd !== undefined) {
      out[GEN_AI.USAGE_COST] = span.usage.costUsd;
    }
  }
  return out;
}

/** Convert a Glasshouse span to an OTLP/JSON span. */
export function toOtlpSpan(span: Span): OtlpSpan {
  const attributes: Attributes = {
    ...span.attributes,
    ...genAiAttributes(span),
    [GLASSHOUSE_SPAN_KIND]: span.kind,
  };
  return {
    traceId: span.traceId,
    spanId: span.spanId,
    ...(span.parentSpanId !== undefined ? { parentSpanId: span.parentSpanId } : {}),
    name: span.name,
    kind: spanKindToOtel(span.kind),
    startTimeUnixNano: String(Math.round(span.startTime * MS_TO_NANO)),
    endTimeUnixNano: String(Math.round(span.endTime * MS_TO_NANO)),
    attributes: encodeAttributes(attributes),
    events: span.events.map((event) => ({
      name: event.name,
      timeUnixNano: String(Math.round(event.timestamp * MS_TO_NANO)),
      attributes: encodeAttributes(event.attributes),
    })),
    status:
      span.status.message === undefined
        ? { code: statusToOtel(span.status.code) }
        : { code: statusToOtel(span.status.code), message: span.status.message },
  };
}

export interface OtlpExportOptions {
  readonly serviceName?: string;
  readonly scopeVersion?: string;
  readonly resourceAttributes?: Attributes;
}

/** Wrap spans into a complete OTLP export envelope. */
export function toOtlpExport(spans: readonly Span[], options: OtlpExportOptions = {}): OtlpExport {
  const resourceAttributes: Attributes = {
    "service.name": options.serviceName ?? "glasshouse",
    ...options.resourceAttributes,
  };
  return {
    resourceSpans: [
      {
        resource: { attributes: encodeAttributes(resourceAttributes) },
        scopeSpans: [
          {
            scope: { name: "@takk/glasshouse", version: options.scopeVersion ?? "1.0.0" },
            spans: spans.map(toOtlpSpan),
          },
        ],
      },
    ],
  };
}

const KNOWN_KINDS: readonly SpanKind[] = [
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

/** Ingest an OTLP/JSON span into the Glasshouse model, recomputing the hash. */
export async function fromOtlpSpan(otlp: OtlpSpan, random?: RandomSource): Promise<Span> {
  if (!/^[0-9a-f]{32}$/.test(otlp.traceId)) {
    throw invalidInput("OTLP span traceId must be 32 lowercase hex characters.", {
      traceId: otlp.traceId,
    });
  }
  const decoded = decodeAttributes(otlp.attributes);
  const startTime = Number(otlp.startTimeUnixNano) / MS_TO_NANO;
  const endTime = Number(otlp.endTimeUnixNano) / MS_TO_NANO;

  const rawKind = decoded[GLASSHOUSE_SPAN_KIND];
  const kind: SpanKind =
    typeof rawKind === "string" && KNOWN_KINDS.includes(rawKind as SpanKind)
      ? (rawKind as SpanKind)
      : "custom";

  const model = decoded[GEN_AI.REQUEST_MODEL] ?? decoded[GEN_AI.RESPONSE_MODEL];
  const provider = decoded[GEN_AI.SYSTEM];
  const agentId = decoded[GEN_AI.AGENT_ID];

  const usage = readUsage(decoded);

  // Strip the attributes we lifted into first-class fields so they are not duplicated.
  const passthrough: Record<string, AttributeValue> = {};
  for (const key of Object.keys(decoded)) {
    if (
      key === GLASSHOUSE_SPAN_KIND ||
      key === GEN_AI.REQUEST_MODEL ||
      key === GEN_AI.RESPONSE_MODEL ||
      key === GEN_AI.SYSTEM ||
      key === GEN_AI.AGENT_ID ||
      key === GEN_AI.USAGE_INPUT_TOKENS ||
      key === GEN_AI.USAGE_OUTPUT_TOKENS ||
      key === GEN_AI.USAGE_TOTAL_TOKENS ||
      key === GEN_AI.USAGE_COST
    ) {
      continue;
    }
    passthrough[key] = decoded[key] as AttributeValue;
  }

  const input: SpanInput = {
    traceId: asTraceId(otlp.traceId),
    spanId: asSpanId(otlp.spanId),
    ...(otlp.parentSpanId !== undefined && otlp.parentSpanId.length > 0
      ? { parentSpanId: asSpanId(otlp.parentSpanId) }
      : {}),
    name: otlp.name,
    kind,
    ...(typeof agentId === "string" ? { agentId } : {}),
    ...(typeof model === "string" ? { model } : {}),
    ...(typeof provider === "string" ? { provider } : {}),
    startTime,
    endTime,
    status:
      otlp.status.message === undefined
        ? { code: statusFromOtel(otlp.status.code) }
        : { code: statusFromOtel(otlp.status.code), message: otlp.status.message },
    attributes: passthrough,
    events: otlp.events.map((event) => ({
      name: event.name,
      timestamp: Number(event.timeUnixNano) / MS_TO_NANO,
      attributes: decodeAttributes(event.attributes),
    })),
    ...(usage !== undefined ? { usage } : {}),
  };
  return createSpan(input, random);
}

function readUsage(decoded: Record<string, AttributeValue>): SpanInput["usage"] {
  const input = decoded[GEN_AI.USAGE_INPUT_TOKENS];
  const output = decoded[GEN_AI.USAGE_OUTPUT_TOKENS];
  const total = decoded[GEN_AI.USAGE_TOTAL_TOKENS];
  const cost = decoded[GEN_AI.USAGE_COST];
  const usage: { -readonly [K in keyof NonNullable<SpanInput["usage"]>]: number } = {};
  if (typeof input === "number") {
    usage.inputTokens = input;
  }
  if (typeof output === "number") {
    usage.outputTokens = output;
  }
  if (typeof total === "number") {
    usage.totalTokens = total;
  }
  if (typeof cost === "number") {
    usage.costUsd = cost;
  }
  return Object.keys(usage).length > 0 ? usage : undefined;
}
