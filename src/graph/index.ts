/**
 * The agent graph: the "glass" in Glasshouse. Given the spans of a trace, it
 * collapses them into the swarm's agents, aggregates each agent's spans, tokens,
 * cost, errors and time, and draws the edges where work crossed from one agent
 * to another (a call, a delegation, a handoff). It detects cycles in that graph
 * and renders to Mermaid, Graphviz DOT, or plain JSON for a dashboard.
 */

import type { Span, SpanKind } from "../types.js";

export const UNATTRIBUTED = "(unattributed)";

export interface AgentNode {
  readonly id: string;
  readonly spanCount: number;
  readonly kinds: Readonly<Partial<Record<SpanKind, number>>>;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly totalTokens: number;
  readonly costUsd: number;
  readonly errorCount: number;
  readonly totalDurationMs: number;
  readonly models: readonly string[];
}

export interface AgentEdge {
  readonly from: string;
  readonly to: string;
  readonly count: number;
  readonly kinds: readonly SpanKind[];
}

export interface AgentGraph {
  readonly traceId: string | undefined;
  readonly nodes: readonly AgentNode[];
  readonly edges: readonly AgentEdge[];
}

interface MutableNode {
  id: string;
  spanCount: number;
  kinds: Partial<Record<SpanKind, number>>;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  costUsd: number;
  errorCount: number;
  totalDurationMs: number;
  models: Set<string>;
}

/** Resolve the agent a span belongs to, inheriting from the nearest ancestor. */
function resolveAgent(span: Span, byId: Map<string, Span>): string {
  let current: Span | undefined = span;
  const guard = new Set<string>();
  while (current) {
    if (current.agentId !== undefined) {
      return current.agentId;
    }
    if (current.parentSpanId === undefined || guard.has(current.spanId)) {
      break;
    }
    guard.add(current.spanId);
    current = byId.get(current.parentSpanId);
  }
  return UNATTRIBUTED;
}

/** Build the agent graph for a set of spans (usually one trace). */
export function buildAgentGraph(spans: readonly Span[]): AgentGraph {
  const byId = new Map<string, Span>();
  for (const span of spans) {
    byId.set(span.spanId, span);
  }

  const nodes = new Map<string, MutableNode>();
  const edges = new Map<
    string,
    { from: string; to: string; count: number; kinds: Set<SpanKind> }
  >();

  const nodeFor = (id: string): MutableNode => {
    let node = nodes.get(id);
    if (!node) {
      node = {
        id,
        spanCount: 0,
        kinds: {},
        inputTokens: 0,
        outputTokens: 0,
        totalTokens: 0,
        costUsd: 0,
        errorCount: 0,
        totalDurationMs: 0,
        models: new Set(),
      };
      nodes.set(id, node);
    }
    return node;
  };

  for (const span of spans) {
    const agent = resolveAgent(span, byId);
    const node = nodeFor(agent);
    node.spanCount += 1;
    node.kinds[span.kind] = (node.kinds[span.kind] ?? 0) + 1;
    node.totalDurationMs += span.durationMs;
    if (span.status.code === "error") {
      node.errorCount += 1;
    }
    if (span.model !== undefined) {
      node.models.add(span.model);
    }
    if (span.usage) {
      node.inputTokens += span.usage.inputTokens ?? 0;
      node.outputTokens += span.usage.outputTokens ?? 0;
      node.totalTokens +=
        span.usage.totalTokens ?? (span.usage.inputTokens ?? 0) + (span.usage.outputTokens ?? 0);
      node.costUsd += span.usage.costUsd ?? 0;
    }

    if (span.parentSpanId !== undefined) {
      const parent = byId.get(span.parentSpanId);
      if (parent) {
        const parentAgent = resolveAgent(parent, byId);
        if (parentAgent !== agent) {
          const key = `${parentAgent} ${agent}`;
          let edge = edges.get(key);
          if (!edge) {
            edge = { from: parentAgent, to: agent, count: 0, kinds: new Set() };
            edges.set(key, edge);
          }
          edge.count += 1;
          edge.kinds.add(span.kind);
          nodeFor(parentAgent);
        }
      }
    }
  }

  return {
    traceId: spans[0]?.traceId,
    nodes: [...nodes.values()]
      .map((node) => ({
        id: node.id,
        spanCount: node.spanCount,
        kinds: node.kinds,
        inputTokens: node.inputTokens,
        outputTokens: node.outputTokens,
        totalTokens: node.totalTokens,
        costUsd: node.costUsd,
        errorCount: node.errorCount,
        totalDurationMs: node.totalDurationMs,
        models: [...node.models].sort(),
      }))
      .sort((a, b) => a.id.localeCompare(b.id)),
    edges: [...edges.values()]
      .map((edge) => ({
        from: edge.from,
        to: edge.to,
        count: edge.count,
        kinds: [...edge.kinds].sort(),
      }))
      .sort((a, b) => a.from.localeCompare(b.from) || a.to.localeCompare(b.to)),
  };
}

/**
 * Find directed cycles in the agent graph with a colored depth-first search.
 * Every node is fully explored at most once (the `done` set), so the search is
 * O(V + E) even on a wide, acyclic fan-in graph. Each distinct cycle is reported
 * once, as a sorted list of the node ids that form it; a self-loop is reported
 * as a single-element list. An empty result means the graph is acyclic.
 */
export function findCycles(graph: AgentGraph): string[][] {
  const adjacency = new Map<string, string[]>();
  const selfLoops = new Set<string>();
  for (const node of graph.nodes) {
    adjacency.set(node.id, []);
  }
  for (const edge of graph.edges) {
    if (edge.from === edge.to) {
      selfLoops.add(edge.from);
      continue;
    }
    adjacency.get(edge.from)?.push(edge.to);
  }

  const cycles: string[][] = [];
  const seen = new Set<string>();

  for (const node of selfLoops) {
    seen.add(node);
    cycles.push([node]);
  }

  const inStack = new Set<string>();
  const done = new Set<string>();
  const stack: string[] = [];

  const visit = (node: string): void => {
    inStack.add(node);
    stack.push(node);
    for (const next of adjacency.get(node) ?? []) {
      if (inStack.has(next)) {
        const start = stack.indexOf(next);
        if (start >= 0) {
          // Dedup by the unique node set, so a single directed cycle is reported
          // once, not once per rotation. Reported as a sorted node-id list.
          const members = [...new Set(stack.slice(start))].sort();
          const signature = members.join(" ");
          if (!seen.has(signature)) {
            seen.add(signature);
            cycles.push(members);
          }
        }
      } else if (!done.has(next)) {
        visit(next);
      }
    }
    inStack.delete(node);
    // Mark fully explored so no node is re-traversed; this is what keeps the
    // search O(V + E) instead of exponential on wide fan-in agent graphs.
    done.add(node);
    stack.pop();
  };

  for (const node of graph.nodes) {
    if (!done.has(node.id)) {
      visit(node.id);
    }
  }
  return cycles;
}

/** True when the agent graph contains at least one cycle. */
export function hasCycle(graph: AgentGraph): boolean {
  return findCycles(graph).length > 0;
}

/** Escape an agent id for a Mermaid quoted label (neutralize syntax/injection). */
function escapeMermaidLabel(text: string): string {
  return text.replace(/[\r\n]+/g, " ").replace(/["[\]{}|<>`]/g, "_");
}

/** Escape an agent id for a Graphviz DOT quoted label. */
function escapeDotLabel(text: string): string {
  return text
    .replace(/\\/g, "\\\\")
    .replace(/"/g, '\\"')
    .replace(/[\r\n]+/g, " ");
}

function nodeStats(node: AgentNode): string {
  const parts = [`spans ${node.spanCount}`];
  if (node.totalTokens > 0) {
    parts.push(`tok ${node.totalTokens}`);
  }
  if (node.costUsd > 0) {
    parts.push(`$${node.costUsd.toFixed(4)}`);
  }
  if (node.errorCount > 0) {
    parts.push(`err ${node.errorCount}`);
  }
  return parts.join(", ");
}

function safeId(id: string, index: number): string {
  return `n${index}_${id.replace(/[^a-zA-Z0-9_]/g, "_")}`;
}

/** Render the agent graph as a Mermaid flowchart. */
export function toMermaid(graph: AgentGraph): string {
  const indexById = new Map<string, number>();
  graph.nodes.forEach((node, index) => {
    indexById.set(node.id, index);
  });
  const lines = ["graph TD"];
  graph.nodes.forEach((node, index) => {
    const label = `${escapeMermaidLabel(node.id)}\\n${nodeStats(node)}`;
    lines.push(`  ${safeId(node.id, index)}["${label}"]`);
  });
  for (const edge of graph.edges) {
    const fromIndex = indexById.get(edge.from);
    const toIndex = indexById.get(edge.to);
    if (fromIndex === undefined || toIndex === undefined) {
      continue;
    }
    const label = edge.count > 1 ? `|${edge.count}|` : "";
    lines.push(`  ${safeId(edge.from, fromIndex)} -->${label} ${safeId(edge.to, toIndex)}`);
  }
  return lines.join("\n");
}

/** Render the agent graph as a Graphviz DOT digraph. */
export function toDot(graph: AgentGraph): string {
  const indexById = new Map<string, number>();
  graph.nodes.forEach((node, index) => {
    indexById.set(node.id, index);
  });
  const lines = ["digraph glasshouse {", "  rankdir=TD;", "  node [shape=box];"];
  graph.nodes.forEach((node, index) => {
    const label = `${escapeDotLabel(node.id)}\\n${nodeStats(node)}`;
    lines.push(`  ${safeId(node.id, index)} [label="${label}"];`);
  });
  for (const edge of graph.edges) {
    const fromIndex = indexById.get(edge.from);
    const toIndex = indexById.get(edge.to);
    if (fromIndex === undefined || toIndex === undefined) {
      continue;
    }
    lines.push(
      `  ${safeId(edge.from, fromIndex)} -> ${safeId(edge.to, toIndex)} [label="${edge.count}"];`,
    );
  }
  lines.push("}");
  return lines.join("\n");
}
