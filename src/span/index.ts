/**
 * The span model: construction with a tamper-evident content hash, validation
 * of the invariants every downstream module relies on, and the parent/child
 * tree that the graph, attribution and loop modules walk.
 */

import { canonicalStringify } from "../canonical.js";
import { GlasshouseError, invalidInput } from "../errors.js";
import { asAgentId, generateSpanId } from "../ids.js";
import type {
  AgentId,
  Attributes,
  AttributeValue,
  RandomSource,
  Span,
  SpanEvent,
  SpanInput,
  SpanStatus,
  TokenUsage,
} from "../types.js";
import { SPAN_KINDS } from "../types.js";
import { randomBytes, sha256Hex } from "../webcrypto.js";

/** A node in the parent/child span tree. */
export interface SpanNode {
  readonly span: Span;
  readonly children: SpanNode[];
}

function assertFiniteTime(label: string, value: number): void {
  if (!Number.isFinite(value)) {
    throw invalidInput(`Span ${label} must be a finite epoch-millisecond number.`, { value });
  }
}

function normalizeScalar(value: unknown): value is import("../types.js").AttributeScalar {
  const type = typeof value;
  return type === "string" || type === "boolean" || (type === "number" && Number.isFinite(value));
}

function normalizeAttributes(attributes: Attributes | undefined): Attributes {
  if (!attributes) {
    return {};
  }
  const out: Record<string, AttributeValue> = {};
  for (const key of Object.keys(attributes).sort()) {
    const value = attributes[key] as AttributeValue;
    if (Array.isArray(value)) {
      if (!value.every(normalizeScalar)) {
        throw invalidInput(`Attribute "${key}" array must contain only finite scalars.`, { key });
      }
      out[key] = [...value];
    } else if (normalizeScalar(value)) {
      out[key] = value;
    } else {
      throw invalidInput(`Attribute "${key}" must be a finite scalar or an array of scalars.`, {
        key,
      });
    }
  }
  return out;
}

function normalizeEvents(events: readonly SpanEvent[] | undefined): readonly SpanEvent[] {
  if (!events || events.length === 0) {
    return [];
  }
  return events
    .map((event) => {
      if (event.name.length === 0) {
        throw invalidInput("Span event name must not be empty.");
      }
      assertFiniteTime("event timestamp", event.timestamp);
      return {
        name: event.name,
        timestamp: event.timestamp,
        attributes: normalizeAttributes(event.attributes),
      };
    })
    .sort((a, b) => a.timestamp - b.timestamp || a.name.localeCompare(b.name));
}

function normalizeUsage(usage: TokenUsage | undefined): TokenUsage | undefined {
  if (!usage) {
    return undefined;
  }
  const out: { -readonly [K in keyof TokenUsage]: TokenUsage[K] } = {};
  for (const key of ["inputTokens", "outputTokens", "totalTokens", "costUsd"] as const) {
    const value = usage[key];
    if (value === undefined) {
      continue;
    }
    if (!Number.isFinite(value) || value < 0) {
      throw invalidInput(`Token usage "${key}" must be a finite, non-negative number.`, { value });
    }
    out[key] = value;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

function normalizeStatus(status: SpanStatus | undefined): SpanStatus {
  if (!status) {
    return { code: "unset" };
  }
  if (status.code !== "unset" && status.code !== "ok" && status.code !== "error") {
    throw invalidInput(`Span status code "${status.code}" is not a valid status.`, {
      code: status.code,
    });
  }
  return status.message === undefined
    ? { code: status.code }
    : { code: status.code, message: status.message };
}

/**
 * The canonical, hash-relevant content of a span: every field except the hash
 * itself. Serializing this deterministically and hashing it makes a span
 * tamper-evident on its own.
 */
function spanContent(span: Omit<Span, "hash">): string {
  return canonicalStringify({
    traceId: span.traceId,
    spanId: span.spanId,
    parentSpanId: span.parentSpanId ?? null,
    name: span.name,
    kind: span.kind,
    agentId: span.agentId ?? null,
    model: span.model ?? null,
    provider: span.provider ?? null,
    startTime: span.startTime,
    endTime: span.endTime,
    durationMs: span.durationMs,
    status: span.status,
    attributes: span.attributes as Record<string, AttributeValue>,
    events: span.events as unknown as import("../canonical.js").JsonValue,
    usage: (span.usage ?? null) as unknown as import("../canonical.js").JsonValue,
  });
}

/** Recompute the SHA-256 content hash of a finished span. */
export async function hashSpan(span: Omit<Span, "hash">): Promise<string> {
  return sha256Hex(spanContent(span));
}

/**
 * Build a finished span from input: validate invariants, generate a span id if
 * absent, compute the duration, normalize attributes and events, and seal it
 * with a content hash.
 */
export async function createSpan(
  input: SpanInput,
  random: RandomSource = randomBytes,
): Promise<Span> {
  if (input.name.length === 0) {
    throw invalidInput("Span name must not be empty.");
  }
  assertFiniteTime("startTime", input.startTime);
  assertFiniteTime("endTime", input.endTime);
  if (input.endTime < input.startTime) {
    throw invalidInput("Span endTime must not precede startTime.", {
      startTime: input.startTime,
      endTime: input.endTime,
    });
  }
  const kind = input.kind ?? "custom";
  if (!SPAN_KINDS.includes(kind)) {
    throw invalidInput(`Span kind "${kind}" is not recognized.`, { kind });
  }

  const spanId = input.spanId ?? generateSpanId(random);
  const agentId: AgentId | undefined =
    input.agentId !== undefined ? asAgentId(input.agentId) : undefined;
  const usage = normalizeUsage(input.usage);

  const base: Omit<Span, "hash"> = {
    traceId: input.traceId,
    spanId,
    ...(input.parentSpanId !== undefined ? { parentSpanId: input.parentSpanId } : {}),
    name: input.name,
    kind,
    ...(agentId !== undefined ? { agentId } : {}),
    ...(input.model !== undefined ? { model: input.model } : {}),
    ...(input.provider !== undefined ? { provider: input.provider } : {}),
    startTime: input.startTime,
    endTime: input.endTime,
    durationMs: input.endTime - input.startTime,
    status: normalizeStatus(input.status),
    attributes: normalizeAttributes(input.attributes),
    events: normalizeEvents(input.events),
    ...(usage !== undefined ? { usage } : {}),
  };
  const hash = await hashSpan(base);
  return { ...base, hash };
}

/** Verify a span's content hash matches its fields. */
export async function verifySpanHash(span: Span): Promise<boolean> {
  const { hash: _hash, ...rest } = span;
  const recomputed = await hashSpan(rest);
  return recomputed === span.hash;
}

/** Look up a span by id within a set. */
export function findSpan(spans: readonly Span[], spanId: string): Span | undefined {
  return spans.find((span) => span.spanId === spanId);
}

/** Direct children of a span within a set, sorted by start time. */
export function childrenOf(spans: readonly Span[], spanId: string): Span[] {
  return spans
    .filter((span) => span.parentSpanId === spanId)
    .sort((a, b) => a.startTime - b.startTime);
}

/**
 * Root spans of a set: those with no parent, or whose parent is not present in
 * the set (a dangling parent is treated as a root so no span is ever orphaned).
 */
export function rootSpans(spans: readonly Span[]): Span[] {
  const ids = new Set(spans.map((span) => span.spanId));
  return spans
    .filter((span) => span.parentSpanId === undefined || !ids.has(span.parentSpanId))
    .sort((a, b) => a.startTime - b.startTime);
}

/**
 * Build the parent/child tree for a set of spans. Detects parent cycles and
 * throws, since a cyclic parent chain is a corrupt trace, not a runtime loop
 * (runtime loops live in the `loops` module and are about repeated work).
 */
export function buildSpanTree(spans: readonly Span[]): SpanNode[] {
  const byId = new Map<string, Span>();
  for (const span of spans) {
    byId.set(span.spanId, span);
  }
  detectParentCycles(spans, byId);

  const build = (span: Span): SpanNode => ({
    span,
    children: childrenOf(spans, span.spanId).map(build),
  });
  return rootSpans(spans).map(build);
}

function detectParentCycles(spans: readonly Span[], byId: Map<string, Span>): void {
  for (const start of spans) {
    const seen = new Set<string>();
    let current: Span | undefined = start;
    while (current?.parentSpanId !== undefined) {
      if (seen.has(current.spanId)) {
        throw new GlasshouseError("invalid_span", "Span parent chain contains a cycle.", {
          spanId: start.spanId,
        });
      }
      seen.add(current.spanId);
      current = byId.get(current.parentSpanId);
    }
  }
}

/** Sum token usage across a set of spans. */
export function totalUsage(
  spans: readonly Span[],
): Required<Pick<TokenUsage, "inputTokens" | "outputTokens" | "totalTokens" | "costUsd">> {
  let inputTokens = 0;
  let outputTokens = 0;
  let totalTokens = 0;
  let costUsd = 0;
  for (const span of spans) {
    if (!span.usage) {
      continue;
    }
    inputTokens += span.usage.inputTokens ?? 0;
    outputTokens += span.usage.outputTokens ?? 0;
    totalTokens +=
      span.usage.totalTokens ?? (span.usage.inputTokens ?? 0) + (span.usage.outputTokens ?? 0);
    costUsd += span.usage.costUsd ?? 0;
  }
  return { inputTokens, outputTokens, totalTokens, costUsd };
}
