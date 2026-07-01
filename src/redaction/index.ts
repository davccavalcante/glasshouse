/**
 * Redaction strips sensitive values out of spans before they leave your
 * infrastructure. A trace is only safe to ship to a hosted dashboard or a
 * third-party collector once secrets, keys and personal data are masked. Rules
 * match attribute keys or scalar values and apply redact, hash, or partial.
 * Hashing is deterministic SHA-256, so a masked value stays joinable across
 * spans without revealing the plaintext.
 */

import { createSpan } from "../span/index.js";
import type {
  AttributeScalar,
  Attributes,
  AttributeValue,
  Span,
  SpanEvent,
  SpanInput,
} from "../types.js";
import { sha256Hex } from "../webcrypto.js";

export type RedactionAction = "redact" | "hash" | "partial";

export interface RedactionRule {
  /** Match an attribute key. */
  readonly key?: RegExp;
  /** Match a scalar value (applied to the stringified value). */
  readonly value?: RegExp;
  readonly action: RedactionAction;
}

export interface RedactionPolicy {
  readonly rules: readonly RedactionRule[];
  /** Characters of context kept on each side for the `partial` action. Default 2. */
  readonly partialKeep?: number;
}

/** Common credential-bearing attribute keys, masked by default. */
export function defaultRedactionPolicy(): RedactionPolicy {
  return {
    rules: [
      {
        key: /(?:^|[._-])(api[._-]?key|authorization|password|passwd|secret|token|bearer)/i,
        action: "redact",
      },
      { key: /(?:^|[._-])(email|user[._-]?id|phone|ssn)/i, action: "hash" },
    ],
    partialKeep: 2,
  };
}

async function applyAction(
  action: RedactionAction,
  value: AttributeScalar,
  partialKeep: number,
): Promise<AttributeScalar> {
  if (action === "redact") {
    return "[redacted]";
  }
  const text = String(value);
  if (action === "hash") {
    return `sha256:${(await sha256Hex(text)).slice(0, 16)}`;
  }
  if (text.length <= partialKeep * 2) {
    return "[redacted]";
  }
  return `${text.slice(0, partialKeep)}...${text.slice(-partialKeep)}`;
}

function matchKey(rules: readonly RedactionRule[], key: string): RedactionRule | undefined {
  return rules.find((rule) => rule.key?.test(key));
}

function matchValue(
  rules: readonly RedactionRule[],
  value: AttributeScalar,
): RedactionRule | undefined {
  const text = String(value);
  return rules.find((rule) => rule.value?.test(text));
}

async function redactScalar(
  rule: RedactionRule,
  value: AttributeScalar,
  policy: RedactionPolicy,
): Promise<AttributeScalar> {
  return applyAction(rule.action, value, policy.partialKeep ?? 2);
}

async function redactAttributes(
  attributes: Attributes,
  policy: RedactionPolicy,
): Promise<Attributes> {
  const out: Record<string, AttributeValue> = {};
  for (const key of Object.keys(attributes)) {
    const value = attributes[key] as AttributeValue;
    const keyRule = matchKey(policy.rules, key);
    if (Array.isArray(value)) {
      const masked: AttributeScalar[] = [];
      for (const item of value) {
        const rule = keyRule ?? matchValue(policy.rules, item);
        masked.push(rule ? await redactScalar(rule, item, policy) : item);
      }
      out[key] = masked;
    } else {
      const scalar = value as AttributeScalar;
      const rule = keyRule ?? matchValue(policy.rules, scalar);
      out[key] = rule ? await redactScalar(rule, scalar, policy) : scalar;
    }
  }
  return out;
}

async function redactEvents(
  events: readonly SpanEvent[],
  policy: RedactionPolicy,
): Promise<SpanEvent[]> {
  const out: SpanEvent[] = [];
  for (const event of events) {
    out.push({
      name: event.name,
      timestamp: event.timestamp,
      attributes: await redactAttributes(event.attributes, policy),
    });
  }
  return out;
}

/** Redact one span under a policy, returning a fresh, re-hashed span. */
export async function redactSpan(span: Span, policy: RedactionPolicy): Promise<Span> {
  const input: SpanInput = {
    traceId: span.traceId,
    spanId: span.spanId,
    ...(span.parentSpanId !== undefined ? { parentSpanId: span.parentSpanId } : {}),
    name: span.name,
    kind: span.kind,
    ...(span.agentId !== undefined ? { agentId: span.agentId } : {}),
    ...(span.model !== undefined ? { model: span.model } : {}),
    ...(span.provider !== undefined ? { provider: span.provider } : {}),
    startTime: span.startTime,
    endTime: span.endTime,
    status: span.status,
    attributes: await redactAttributes(span.attributes, policy),
    events: await redactEvents(span.events, policy),
    ...(span.usage !== undefined ? { usage: span.usage } : {}),
  };
  return createSpan(input);
}

/** Redact a set of spans under one policy. */
export async function redactSpans(
  spans: readonly Span[],
  policy: RedactionPolicy,
): Promise<Span[]> {
  const out: Span[] = [];
  for (const span of spans) {
    out.push(await redactSpan(span, policy));
  }
  return out;
}
