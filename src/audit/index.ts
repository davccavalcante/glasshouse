/**
 * A tamper-evident audit chain over emitted spans. Each entry hashes the span's
 * content hash together with the previous entry's hash, so any later edit,
 * reorder, or deletion breaks the linkage and verification reports exactly where.
 * Appends are serialized internally, so concurrent appends keep the chain valid
 * rather than racing on the head.
 */

import { canonicalStringify } from "../canonical.js";
import type { Clock, Span } from "../types.js";
import { sha256Hex } from "../webcrypto.js";

export const GENESIS_HASH = "0".repeat(64);

export interface AuditEntry {
  readonly index: number;
  readonly spanId: string;
  readonly traceId: string;
  readonly spanHash: string;
  readonly timestamp: number;
  readonly previousHash: string;
  readonly hash: string;
}

/** Compute the linking hash of an entry from its content and the previous hash. */
export async function hashEntry(entry: Omit<AuditEntry, "hash">): Promise<string> {
  return sha256Hex(
    canonicalStringify({
      index: entry.index,
      spanId: entry.spanId,
      traceId: entry.traceId,
      spanHash: entry.spanHash,
      timestamp: entry.timestamp,
      previousHash: entry.previousHash,
    }),
  );
}

export interface AuditChainOptions {
  readonly clock?: Clock;
}

export class AuditChain {
  private readonly clock: Clock;
  private readonly log: AuditEntry[] = [];
  private tail: Promise<unknown> = Promise.resolve();

  constructor(options: AuditChainOptions = {}) {
    this.clock = options.clock ?? (() => Date.now());
  }

  /** Append a span to the chain. Serialized so concurrent appends never race. */
  append(span: Span): Promise<AuditEntry> {
    const run = async (): Promise<AuditEntry> => {
      const previousHash = this.log.at(-1)?.hash ?? GENESIS_HASH;
      const base: Omit<AuditEntry, "hash"> = {
        index: this.log.length,
        spanId: span.spanId,
        traceId: span.traceId,
        spanHash: span.hash,
        timestamp: this.clock(),
        previousHash,
      };
      const hash = await hashEntry(base);
      const entry: AuditEntry = { ...base, hash };
      this.log.push(entry);
      return entry;
    };
    const next = this.tail.then(run, run);
    this.tail = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  get entries(): readonly AuditEntry[] {
    return this.log;
  }

  get head(): string {
    return this.log.at(-1)?.hash ?? GENESIS_HASH;
  }

  get length(): number {
    return this.log.length;
  }
}

export interface ChainVerification {
  readonly valid: boolean;
  readonly brokenAt?: number;
  readonly reason?: string;
}

/**
 * Verify the integrity of a chain: indices are sequential, each entry links to
 * the previous entry's hash, and each entry's recomputed hash matches. Reports
 * the first broken index.
 */
export async function verifyChain(entries: readonly AuditEntry[]): Promise<ChainVerification> {
  let previousHash = GENESIS_HASH;
  for (let i = 0; i < entries.length; i += 1) {
    const entry = entries[i] as AuditEntry;
    if (entry.index !== i) {
      return { valid: false, brokenAt: i, reason: "index out of sequence" };
    }
    if (entry.previousHash !== previousHash) {
      return { valid: false, brokenAt: i, reason: "previousHash does not link to prior entry" };
    }
    const { hash, ...rest } = entry;
    const recomputed = await hashEntry(rest);
    if (recomputed !== hash) {
      return { valid: false, brokenAt: i, reason: "entry hash mismatch" };
    }
    previousHash = hash;
  }
  return { valid: true };
}
