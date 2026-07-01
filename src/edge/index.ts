/**
 * Edge-friendly exporters. These push spans off the box over the global `fetch`,
 * with no Node dependency, so they run on Cloudflare Workers, Vercel Edge, Deno,
 * Bun and the browser. `otlpHttpExporter` speaks the OTLP/HTTP JSON protocol that
 * every collector and OpenTelemetry-compatible backend accepts; `fetchSpanExporter`
 * posts the raw Glasshouse spans to any endpoint you control.
 */

import type { OtlpExportOptions } from "../otel/index.js";
import { toOtlpExport } from "../otel/index.js";
import type { SpanExporter } from "../tracer/index.js";
import type { Span } from "../types.js";

export interface FetchResponseLike {
  readonly ok: boolean;
  readonly status: number;
}

export type FetchLike = (
  url: string,
  init: { method: string; headers: Record<string, string>; body: string },
) => Promise<FetchResponseLike>;

function resolveFetch(injected?: FetchLike): FetchLike {
  if (injected) {
    return injected;
  }
  const globalFetch = (globalThis as { fetch?: unknown }).fetch;
  if (typeof globalFetch !== "function") {
    throw new Error("No global fetch available; pass a fetchImpl to the exporter.");
  }
  return globalFetch as FetchLike;
}

export interface OtlpHttpExporterOptions extends OtlpExportOptions {
  readonly headers?: Record<string, string>;
  readonly fetchImpl?: FetchLike;
  /** Called when a batch fails to deliver, instead of throwing. */
  readonly onError?: (error: unknown) => void;
}

/**
 * Export spans to an OTLP/HTTP JSON endpoint (a collector's `/v1/traces`). Each
 * batch becomes one OTLP export envelope. Delivery failures are reported through
 * `onError` rather than thrown, so a tracing fault never breaks the traced path.
 */
export function otlpHttpExporter(
  endpoint: string,
  options: OtlpHttpExporterOptions = {},
): SpanExporter {
  const fetchImpl = resolveFetch(options.fetchImpl);
  const exportOptions: OtlpExportOptions = {
    ...(options.serviceName !== undefined ? { serviceName: options.serviceName } : {}),
    ...(options.scopeVersion !== undefined ? { scopeVersion: options.scopeVersion } : {}),
    ...(options.resourceAttributes !== undefined
      ? { resourceAttributes: options.resourceAttributes }
      : {}),
  };
  return {
    async export(spans: readonly Span[]) {
      if (spans.length === 0) {
        return;
      }
      try {
        await fetchImpl(endpoint, {
          method: "POST",
          headers: { "content-type": "application/json", ...options.headers },
          body: JSON.stringify(toOtlpExport(spans, exportOptions)),
        });
      } catch (error) {
        if (options.onError) {
          options.onError(error);
        } else {
          throw error;
        }
      }
    },
  };
}

export interface FetchSpanExporterOptions {
  readonly headers?: Record<string, string>;
  readonly fetchImpl?: FetchLike;
  readonly onError?: (error: unknown) => void;
}

/** Export raw Glasshouse spans as JSON to any HTTP endpoint. */
export function fetchSpanExporter(
  endpoint: string,
  options: FetchSpanExporterOptions = {},
): SpanExporter {
  const fetchImpl = resolveFetch(options.fetchImpl);
  return {
    async export(spans: readonly Span[]) {
      if (spans.length === 0) {
        return;
      }
      try {
        await fetchImpl(endpoint, {
          method: "POST",
          headers: { "content-type": "application/json", ...options.headers },
          body: JSON.stringify({ spans }),
        });
      } catch (error) {
        if (options.onError) {
          options.onError(error);
        } else {
          throw error;
        }
      }
    },
  };
}
