/**
 * The Tracer turns running work into finished spans. A `LiveSpan` is the mutable
 * handle you hold while an agent thinks, calls a model, or runs a tool; calling
 * `end()` seals it into an immutable, hashed `Span`. The `observe` wrapper does
 * the start, status, error capture and end for you, which is the everyday way to
 * make a swarm transparent.
 */

import { generateSpanId, generateTraceId } from "../ids.js";
import { createSpan } from "../span/index.js";
import type {
  Attributes,
  AttributeValue,
  Clock,
  RandomSource,
  Span,
  SpanEvent,
  SpanKind,
  SpanStatus,
  SpanStatusCode,
  TokenUsage,
  Trace,
  TraceId,
} from "../types.js";
import { randomBytes } from "../webcrypto.js";

/** A sink that receives spans as they finish (file, edge, OTLP, and so on). */
export interface SpanExporter {
  export(spans: readonly Span[]): void | Promise<void>;
}

export interface TracerOptions {
  readonly clock?: Clock;
  readonly random?: RandomSource;
  readonly exporters?: readonly SpanExporter[];
}

export interface StartSpanOptions {
  readonly kind?: SpanKind;
  readonly agentId?: string;
  readonly model?: string;
  readonly provider?: string;
  readonly traceId?: TraceId;
  readonly parent?: LiveSpan;
  readonly parentSpanId?: string;
  readonly attributes?: Attributes;
  readonly startTime?: number;
}

interface SpanSink {
  register(span: Span): Promise<void>;
  now(): number;
  random: RandomSource;
}

/**
 * The mutable handle for a span that is still running. Builder methods return
 * `this` so calls chain. `end()` is idempotent: the first call seals and stores
 * the span, later calls return the same sealed span.
 */
export class LiveSpan {
  readonly traceId: TraceId;
  readonly spanId: string;
  readonly parentSpanId: string | undefined;
  readonly name: string;
  readonly kind: SpanKind;

  private readonly sink: SpanSink;
  private readonly startTime: number;
  private readonly attributes: Record<string, AttributeValue>;
  private readonly events: SpanEvent[] = [];
  private status: SpanStatus = { code: "unset" };
  private usage: TokenUsage | undefined;
  private agentId: string | undefined;
  private model: string | undefined;
  private provider: string | undefined;
  private sealed: Span | undefined;

  constructor(sink: SpanSink, name: string, options: StartSpanOptions) {
    if (name.length === 0) {
      throw new Error("Span name must not be empty.");
    }
    this.sink = sink;
    this.name = name;
    this.kind = options.kind ?? "custom";
    this.traceId = options.traceId ?? options.parent?.traceId ?? generateTraceId(sink.random);
    this.spanId = generateSpanId(sink.random);
    this.parentSpanId = options.parent?.spanId ?? options.parentSpanId;
    this.startTime = options.startTime ?? sink.now();
    this.attributes = { ...(options.attributes ?? {}) };
    this.agentId = options.agentId;
    this.model = options.model;
    this.provider = options.provider;
  }

  setAttribute(key: string, value: AttributeValue): this {
    this.attributes[key] = value;
    return this;
  }

  setAttributes(attributes: Attributes): this {
    for (const key of Object.keys(attributes)) {
      this.attributes[key] = attributes[key] as AttributeValue;
    }
    return this;
  }

  addEvent(name: string, attributes: Attributes = {}, timestamp?: number): this {
    this.events.push({ name, timestamp: timestamp ?? this.sink.now(), attributes });
    return this;
  }

  setStatus(code: SpanStatusCode, message?: string): this {
    this.status = message === undefined ? { code } : { code, message };
    return this;
  }

  setUsage(usage: TokenUsage): this {
    this.usage = usage;
    return this;
  }

  setAgent(agentId: string): this {
    this.agentId = agentId;
    return this;
  }

  setModel(model: string, provider?: string): this {
    this.model = model;
    if (provider !== undefined) {
      this.provider = provider;
    }
    return this;
  }

  /** Mark the span failed and attach an exception event from the error. */
  recordError(error: unknown): this {
    const message = error instanceof Error ? error.message : String(error);
    const type = error instanceof Error ? error.name : typeof error;
    this.setStatus("error", message);
    this.addEvent("exception", { "exception.type": type, "exception.message": message });
    return this;
  }

  /** Start a child span that shares this span's trace and points back to it. */
  startChild(name: string, options: StartSpanOptions = {}): LiveSpan {
    return new LiveSpan(this.sink, name, { ...options, parent: this });
  }

  get ended(): boolean {
    return this.sealed !== undefined;
  }

  /** Seal the span and register it with the tracer. Idempotent. */
  async end(endTime?: number): Promise<Span> {
    if (this.sealed) {
      return this.sealed;
    }
    const finishedAt = endTime ?? this.sink.now();
    const span = await createSpan(
      {
        traceId: this.traceId,
        spanId: this.spanId as Span["spanId"],
        ...(this.parentSpanId !== undefined
          ? { parentSpanId: this.parentSpanId as Span["spanId"] }
          : {}),
        name: this.name,
        kind: this.kind,
        ...(this.agentId !== undefined ? { agentId: this.agentId } : {}),
        ...(this.model !== undefined ? { model: this.model } : {}),
        ...(this.provider !== undefined ? { provider: this.provider } : {}),
        startTime: this.startTime,
        endTime: finishedAt < this.startTime ? this.startTime : finishedAt,
        status: this.status,
        attributes: this.attributes,
        events: this.events,
        ...(this.usage !== undefined ? { usage: this.usage } : {}),
      },
      this.sink.random,
    );
    this.sealed = span;
    await this.sink.register(span);
    return span;
  }
}

/** The Tracer collects finished spans and fans them out to exporters. */
export class Tracer {
  private readonly clock: Clock;
  private readonly randomSource: RandomSource;
  private readonly exporters: SpanExporter[];
  private readonly finished: Span[] = [];
  private readonly sink: SpanSink;

  constructor(options: TracerOptions = {}) {
    this.clock = options.clock ?? (() => Date.now());
    this.randomSource = options.random ?? randomBytes;
    this.exporters = [...(options.exporters ?? [])];
    this.sink = {
      now: () => this.clock(),
      random: this.randomSource,
      register: async (span) => {
        this.finished.push(span);
        for (const exporter of this.exporters) {
          await exporter.export([span]);
        }
      },
    };
  }

  /** Begin a new span. The returned handle must be `end()`ed. */
  startSpan(name: string, options: StartSpanOptions = {}): LiveSpan {
    return new LiveSpan(this.sink, name, options);
  }

  /**
   * Run `fn` inside a span: start it, pass the live handle to `fn`, mark it `ok`
   * on success or capture the error and mark it `error` on throw, and end it
   * either way. Returns whatever `fn` returns.
   */
  async observe<T>(
    name: string,
    fn: (span: LiveSpan) => T | Promise<T>,
    options: StartSpanOptions = {},
  ): Promise<T> {
    const span = this.startSpan(name, options);
    try {
      const result = await fn(span);
      if (!span.ended) {
        span.setStatus("ok");
        await span.end();
      }
      return result;
    } catch (error) {
      if (!span.ended) {
        span.recordError(error);
        await span.end();
      }
      throw error;
    }
  }

  /** All finished spans, in the order they ended. */
  get spans(): readonly Span[] {
    return this.finished;
  }

  /** The spans of a single trace. */
  trace(traceId: string): Trace {
    return {
      traceId: traceId as TraceId,
      spans: this.finished.filter((span) => span.traceId === traceId),
    };
  }

  /** Every distinct trace collected so far. */
  traces(): Trace[] {
    const byTrace = new Map<string, Span[]>();
    for (const span of this.finished) {
      const bucket = byTrace.get(span.traceId);
      if (bucket) {
        bucket.push(span);
      } else {
        byTrace.set(span.traceId, [span]);
      }
    }
    return [...byTrace.entries()].map(([traceId, spans]) => ({
      traceId: traceId as TraceId,
      spans,
    }));
  }

  addExporter(exporter: SpanExporter): this {
    this.exporters.push(exporter);
    return this;
  }

  /** Re-export every collected span through the given exporter (or all). */
  async flush(exporter?: SpanExporter): Promise<void> {
    const targets = exporter ? [exporter] : this.exporters;
    for (const target of targets) {
      await target.export(this.finished);
    }
  }

  /** Drop all collected spans. */
  reset(): void {
    this.finished.length = 0;
  }
}

/** A simple in-memory exporter that accumulates spans for inspection or testing. */
export class InMemorySpanExporter implements SpanExporter {
  private readonly collected: Span[] = [];

  export(spans: readonly Span[]): void {
    this.collected.push(...spans);
  }

  get spans(): readonly Span[] {
    return this.collected;
  }

  reset(): void {
    this.collected.length = 0;
  }
}
