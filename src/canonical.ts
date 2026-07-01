/**
 * Deterministic JSON serialization. Object keys are emitted in sorted order at
 * every depth so the same logical value always produces the same string, which
 * is what makes content hashing of spans and signing of snapshots stable across
 * runtimes and across runs.
 */

import { invalidInput } from "./errors.js";

export type JsonValue =
  | null
  | boolean
  | number
  | string
  | JsonValue[]
  | { [key: string]: JsonValue };

/**
 * Stringify a JSON value with keys sorted lexicographically at every level.
 * Rejects values that are not representable as canonical JSON (undefined,
 * functions, symbols, NaN, Infinity, BigInt) so a hash never silently depends
 * on a lossy encoding.
 */
export function canonicalStringify(value: unknown): string {
  return encode(value);
}

function encode(value: unknown): string {
  if (value === null) {
    return "null";
  }
  const type = typeof value;
  if (type === "boolean") {
    return value ? "true" : "false";
  }
  if (type === "number") {
    if (!Number.isFinite(value as number)) {
      throw invalidInput("Cannot canonicalize a non-finite number.", { value });
    }
    return JSON.stringify(value);
  }
  if (type === "string") {
    return JSON.stringify(value);
  }
  if (type === "bigint") {
    throw invalidInput("Cannot canonicalize a bigint.", { value: String(value) });
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => encode(item)).join(",")}]`;
  }
  if (type === "object") {
    const record = value as Record<string, unknown>;
    const keys = Object.keys(record).sort();
    const parts: string[] = [];
    for (const key of keys) {
      const entry = record[key];
      if (entry === undefined) {
        continue;
      }
      parts.push(`${JSON.stringify(key)}:${encode(entry)}`);
    }
    return `{${parts.join(",")}}`;
  }
  throw invalidInput(`Cannot canonicalize a value of type ${type}.`, { type });
}
