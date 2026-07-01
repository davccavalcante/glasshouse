/**
 * Observability as a Model Context Protocol surface. A trace assistant exposes
 * the swarm's spans, the agent graph, and a span query as MCP tools plus a
 * readable resource, all as plain objects that register on any MCP server
 * without an SDK dependency. An agent debugging another agent can ask "show me
 * the graph" or "which spans failed" through the same protocol it already speaks.
 */

import { buildAgentGraph, toMermaid } from "../graph/index.js";
import type { Span, SpanKind } from "../types.js";

export interface McpToolResult {
  readonly content: ReadonlyArray<{ readonly type: "text"; readonly text: string }>;
  readonly isError?: boolean;
}

export interface McpToolDefinition {
  readonly name: string;
  readonly description: string;
  readonly inputSchema: {
    readonly type: "object";
    readonly properties: Readonly<Record<string, unknown>>;
    readonly required?: readonly string[];
  };
  readonly handler: (args: Readonly<Record<string, unknown>>) => Promise<McpToolResult>;
}

export interface McpResourceDefinition {
  readonly uri: string;
  readonly name: string;
  readonly description: string;
  readonly mimeType: string;
  readonly read: () => Promise<{
    readonly uri: string;
    readonly mimeType: string;
    readonly text: string;
  }>;
}

/** Anything that can hand the tools a current set of spans (a Tracer fits). */
export interface TraceSource {
  readonly spans: readonly Span[];
}

function text(value: string): McpToolResult {
  return { content: [{ type: "text", text: value }] };
}

function asString(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function spansForTrace(source: TraceSource, traceId: string | undefined): Span[] {
  const all = source.spans;
  if (traceId === undefined) {
    return [...all];
  }
  return all.filter((span) => span.traceId === traceId);
}

/** Tool: return the spans of a trace (or all spans) as JSON. */
export function createTraceTool(source: TraceSource): McpToolDefinition {
  return {
    name: "glasshouse_trace",
    description:
      "Return the spans of a trace as JSON. Omit traceId to return every collected span.",
    inputSchema: {
      type: "object",
      properties: {
        traceId: { type: "string", description: "32-hex-character trace id; omit for all spans." },
      },
    },
    async handler(args) {
      const spans = spansForTrace(source, asString(args.traceId));
      return text(JSON.stringify({ count: spans.length, spans }, null, 2));
    },
  };
}

/** Tool: build and return the agent graph (Mermaid plus the structured graph). */
export function createGraphTool(source: TraceSource): McpToolDefinition {
  return {
    name: "glasshouse_graph",
    description: "Build the agent graph for a trace and return it as Mermaid and structured JSON.",
    inputSchema: {
      type: "object",
      properties: {
        traceId: { type: "string", description: "32-hex-character trace id; omit for all spans." },
      },
    },
    async handler(args) {
      const spans = spansForTrace(source, asString(args.traceId));
      const graph = buildAgentGraph(spans);
      return text(JSON.stringify({ mermaid: toMermaid(graph), graph }, null, 2));
    },
  };
}

/** Tool: query spans by agent, kind, status, or name substring. */
export function createQueryTool(source: TraceSource): McpToolDefinition {
  return {
    name: "glasshouse_query",
    description:
      "Query spans by traceId, agentId, kind, status (ok/error/unset), or a name substring.",
    inputSchema: {
      type: "object",
      properties: {
        traceId: { type: "string" },
        agentId: { type: "string" },
        kind: { type: "string" },
        status: { type: "string", enum: ["unset", "ok", "error"] },
        name: { type: "string", description: "Case-insensitive substring of the span name." },
      },
    },
    async handler(args) {
      const traceId = asString(args.traceId);
      const agentId = asString(args.agentId);
      const kind = asString(args.kind) as SpanKind | undefined;
      const status = asString(args.status);
      const name = asString(args.name)?.toLowerCase();
      const spans = source.spans.filter((span) => {
        if (traceId && span.traceId !== traceId) {
          return false;
        }
        if (agentId && span.agentId !== agentId) {
          return false;
        }
        if (kind && span.kind !== kind) {
          return false;
        }
        if (status && span.status.code !== status) {
          return false;
        }
        if (name && !span.name.toLowerCase().includes(name)) {
          return false;
        }
        return true;
      });
      return text(JSON.stringify({ count: spans.length, spans }, null, 2));
    },
  };
}

/** All three trace tools, ready to register on an MCP server. */
export function createTraceTools(source: TraceSource): McpToolDefinition[] {
  return [createTraceTool(source), createGraphTool(source), createQueryTool(source)];
}

/** A readable MCP resource exposing the current spans as JSON. */
export function createTraceResource(
  source: TraceSource,
  uri = "glasshouse://traces",
): McpResourceDefinition {
  return {
    uri,
    name: "Glasshouse traces",
    description: "The spans collected by this Glasshouse tracer, as JSON.",
    mimeType: "application/json",
    async read() {
      return {
        uri,
        mimeType: "application/json",
        text: JSON.stringify({ count: source.spans.length, spans: source.spans }, null, 2),
      };
    },
  };
}
