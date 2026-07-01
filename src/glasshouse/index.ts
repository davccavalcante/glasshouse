/**
 * The Glasshouse facade: the one object most callers hold. It wraps a tracer so
 * you `observe` work into spans, and on top of those spans it gives you the
 * agent graph, loop detection, failure attribution, token and cost totals, an
 * optional tamper-evident audit chain, OTLP export, and Ed25519-signed
 * snapshots. The whole thing is node-free and runs wherever Web Crypto does.
 */

import { type Alert, type AlertDeliveryResult, AlertDispatcher } from "../alerts/index.js";
import { attributeFailure, type FailureAttribution } from "../attribution/index.js";
import {
  AuditChain,
  type AuditEntry,
  type ChainVerification,
  verifyChain,
} from "../audit/index.js";
import { type AgentGraph, buildAgentGraph, toMermaid } from "../graph/index.js";
import { renderTraceHtml, type TraceHtmlOptions } from "../html/index.js";
import { detectLoops, type LoopFinding, type LoopOptions } from "../loops/index.js";
import { type OtlpExport, type OtlpExportOptions, toOtlpExport } from "../otel/index.js";
import { type Jwk, type SignedSnapshot, signSnapshot } from "../signing/index.js";
import { totalUsage } from "../span/index.js";
import {
  type LiveSpan,
  type SpanExporter,
  type StartSpanOptions,
  Tracer,
} from "../tracer/index.js";
import type { Clock, RandomSource, Span, TokenUsage, Trace } from "../types.js";

export interface GlasshouseOptions {
  readonly clock?: Clock;
  readonly random?: RandomSource;
  readonly exporters?: readonly SpanExporter[];
  /** Maintain a tamper-evident audit chain over every finished span. Default false. */
  readonly audit?: boolean;
  /** A dispatcher used by `alert`. Defaults to an empty dispatcher. */
  readonly dispatcher?: AlertDispatcher;
}

export interface TraceSnapshot {
  readonly traceId: string;
  readonly createdAt: number;
  readonly spanCount: number;
  readonly spans: readonly Span[];
  readonly auditHead: string | undefined;
}

export class Glasshouse {
  readonly tracer: Tracer;
  private readonly clock: Clock;
  private readonly auditChain: AuditChain | undefined;
  private readonly dispatcher: AlertDispatcher;

  constructor(options: GlasshouseOptions = {}) {
    this.clock = options.clock ?? (() => Date.now());
    this.dispatcher = options.dispatcher ?? new AlertDispatcher();
    this.auditChain = options.audit ? new AuditChain({ clock: this.clock }) : undefined;

    const exporters: SpanExporter[] = [...(options.exporters ?? [])];
    if (this.auditChain) {
      const chain = this.auditChain;
      exporters.push({
        export: async (spans) => {
          for (const span of spans) {
            await chain.append(span);
          }
        },
      });
    }
    this.tracer = new Tracer({
      ...(options.clock !== undefined ? { clock: options.clock } : {}),
      ...(options.random !== undefined ? { random: options.random } : {}),
      exporters,
    });
  }

  /** Begin a span; you must `end()` it. */
  startSpan(name: string, options?: StartSpanOptions): LiveSpan {
    return this.tracer.startSpan(name, options);
  }

  /** Run `fn` inside a span, capturing success, error and timing automatically. */
  observe<T>(
    name: string,
    fn: (span: LiveSpan) => T | Promise<T>,
    options?: StartSpanOptions,
  ): Promise<T> {
    return this.tracer.observe(name, fn, options);
  }

  /** Every finished span, in end order. */
  get spans(): readonly Span[] {
    return this.tracer.spans;
  }

  private select(traceId?: string): Span[] {
    return traceId === undefined
      ? [...this.tracer.spans]
      : this.tracer.spans.filter((span) => span.traceId === traceId);
  }

  /** The spans of a trace as a `Trace`. */
  trace(traceId: string): Trace {
    return this.tracer.trace(traceId);
  }

  /** The agent graph for a trace (or all spans). */
  graph(traceId?: string): AgentGraph {
    return buildAgentGraph(this.select(traceId));
  }

  /** The agent graph rendered as Mermaid. */
  mermaid(traceId?: string): string {
    return toMermaid(this.graph(traceId));
  }

  /** Runtime loop findings for a trace (or all spans). */
  loops(traceId?: string, options?: LoopOptions): LoopFinding[] {
    return detectLoops(this.select(traceId), options);
  }

  /** Failure attribution for a trace (or all spans). */
  attribute(traceId?: string): FailureAttribution {
    return attributeFailure(this.select(traceId));
  }

  /** Aggregate token usage and cost for a trace (or all spans). */
  totals(traceId?: string): Required<TokenUsage> {
    return totalUsage(this.select(traceId));
  }

  /** The audit chain entries, empty when auditing is disabled. */
  auditTrail(): readonly AuditEntry[] {
    return this.auditChain?.entries ?? [];
  }

  /** Verify the audit chain integrity. Trivially valid when auditing is off. */
  async verifyAudit(): Promise<ChainVerification> {
    if (!this.auditChain) {
      return { valid: true };
    }
    return verifyChain(this.auditChain.entries);
  }

  /** A portable snapshot of a trace. */
  snapshot(traceId?: string): TraceSnapshot {
    const spans = this.select(traceId);
    return {
      traceId: (traceId ?? spans[0]?.traceId ?? "") as string,
      createdAt: this.clock(),
      spanCount: spans.length,
      spans,
      auditHead: this.auditChain?.head,
    };
  }

  /** A snapshot sealed with an Ed25519 signature. */
  sealedSnapshot(
    traceId: string | undefined,
    privateKey: Jwk,
    publicKey: Jwk,
  ): Promise<SignedSnapshot<TraceSnapshot>> {
    return signSnapshot(this.snapshot(traceId), privateKey, publicKey);
  }

  /** Export a trace (or all spans) as an OTLP envelope. */
  toOtlp(traceId?: string, options?: OtlpExportOptions): OtlpExport {
    return toOtlpExport(this.select(traceId), options);
  }

  /**
   * Render a trace (or all spans) as a single self-contained HTML document
   * string: the agent graph as inline SVG, the span table, the loop and
   * failure-attribution findings, and an integrity panel carrying the audit
   * head. It opens from `file://` with no server and no runtime dependency.
   */
  toHtml(traceId?: string, options?: TraceHtmlOptions): string {
    const auditHead = this.auditChain?.head;
    return renderTraceHtml(this.select(traceId), {
      ...(options ?? {}),
      ...(auditHead !== undefined && options?.auditHead === undefined ? { auditHead } : {}),
    });
  }

  /** Fan an alert out through the configured dispatcher. */
  alert(alert: Alert): Promise<AlertDeliveryResult[]> {
    return this.dispatcher.dispatch(alert);
  }

  /** Drop all collected spans (the audit chain is preserved). */
  reset(): void {
    this.tracer.reset();
  }
}

/** Construct a Glasshouse. */
export function createGlasshouse(options?: GlasshouseOptions): Glasshouse {
  return new Glasshouse(options);
}
