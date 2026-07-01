/**
 * A self-contained, offline, zero-dependency HTML viewer for a trace. It turns a
 * set of spans into a single static `.html` string that opens from `file://`
 * with no server, no network, no build step, and no runtime dependency: the data
 * and the renderer are inlined. The agent graph is drawn as hand-written SVG (no
 * Mermaid runtime), the span table and findings are plain HTML, and an integrity
 * panel surfaces the audit head and any Ed25519 signature so the tamper-evident
 * trace is something a human, an auditor, or a regulator can open and read on
 * their own infrastructure. Every dynamic value is HTML-escaped, so a crafted
 * agent id or span name cannot inject markup. This is the glass house made
 * literal; it reads spans only and never orchestrates.
 */

import { attributeFailure } from "../attribution/index.js";
import { type AgentGraph, buildAgentGraph } from "../graph/index.js";
import { detectLoops, type LoopOptions } from "../loops/index.js";
import type { Jwk } from "../signing/index.js";
import { totalUsage } from "../span/index.js";
import type { Severity, Span } from "../types.js";

export interface TraceHtmlOptions {
  /** Document title and on-page heading. Defaults to "Glasshouse trace". */
  readonly title?: string;
  /** The audit-chain head hash to display in the integrity panel. */
  readonly auditHead?: string;
  /** An Ed25519 signature over the trace snapshot, shown in the integrity panel. */
  readonly signature?: {
    readonly algorithm: string;
    readonly signature: string;
    readonly publicKey: Jwk;
  };
  /** Loop-detection options forwarded to `detectLoops`. */
  readonly loopOptions?: LoopOptions;
  /** Cap the rendered span rows; the rest are summarized. Default 500. */
  readonly maxRows?: number;
}

const ESCAPE: Readonly<Record<string, string>> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

/** HTML-escape any value so dynamic content can never inject markup. */
function esc(value: unknown): string {
  return String(value).replace(/[&<>"']/g, (char) => ESCAPE[char] ?? char);
}

function truncate(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 1)}…`;
}

function money(value: number): string {
  return `$${value.toFixed(4)}`;
}

const SEVERITY_COLOR: Readonly<Record<Severity, string>> = {
  info: "#78716c",
  low: "#a16207",
  medium: "#b45309",
  high: "#c2410c",
  critical: "#dc2626",
};

function renderGraphSvg(graph: AgentGraph): string {
  const nodes = graph.nodes;
  const n = nodes.length;
  if (n === 0) {
    return '<p class="empty">No agents in this trace.</p>';
  }
  const width = 680;
  const height = 420;
  const cx = width / 2;
  const cy = height / 2;
  const radius = n === 1 ? 0 : Math.min(150, 90 + n * 8);
  const nodeR = 22;

  const positions = nodes.map((_, i) => {
    if (n === 1) {
      return { x: cx, y: cy };
    }
    const angle = -Math.PI / 2 + (2 * Math.PI * i) / n;
    return { x: cx + radius * Math.cos(angle), y: cy + radius * Math.sin(angle) };
  });
  const indexById = new Map(nodes.map((node, i) => [node.id, i]));

  const edgeSvg: string[] = [];
  for (const edge of graph.edges) {
    const fromIndex = indexById.get(edge.from);
    const toIndex = indexById.get(edge.to);
    if (fromIndex === undefined || toIndex === undefined || fromIndex === toIndex) {
      continue;
    }
    const a = positions[fromIndex] as { x: number; y: number };
    const b = positions[toIndex] as { x: number; y: number };
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len = Math.hypot(dx, dy) || 1;
    const ux = dx / len;
    const uy = dy / len;
    const sx = a.x + ux * nodeR;
    const sy = a.y + uy * nodeR;
    const ex = b.x - ux * (nodeR + 8);
    const ey = b.y - uy * (nodeR + 8);
    edgeSvg.push(
      `<line x1="${sx.toFixed(1)}" y1="${sy.toFixed(1)}" x2="${ex.toFixed(1)}" y2="${ey.toFixed(1)}" class="edge" marker-end="url(#arrow)"/>`,
    );
    if (edge.count > 1) {
      const mx = (sx + ex) / 2;
      const my = (sy + ey) / 2;
      edgeSvg.push(
        `<text x="${mx.toFixed(1)}" y="${my.toFixed(1)}" class="edge-label">${esc(edge.count)}</text>`,
      );
    }
  }

  const nodeSvg = nodes.map((node, i) => {
    const pos = positions[i] as { x: number; y: number };
    const fill = node.errorCount > 0 ? "#dc2626" : "#1c1917";
    const label = esc(truncate(node.id, 16));
    const stats = esc(
      `${node.spanCount} span${node.spanCount === 1 ? "" : "s"}${
        node.totalTokens > 0 ? `, ${node.totalTokens} tok` : ""
      }${node.costUsd > 0 ? `, ${money(node.costUsd)}` : ""}`,
    );
    return [
      `<circle cx="${pos.x.toFixed(1)}" cy="${pos.y.toFixed(1)}" r="${nodeR}" fill="${fill}"/>`,
      `<text x="${pos.x.toFixed(1)}" y="${(pos.y + nodeR + 16).toFixed(1)}" class="node-label">${label}</text>`,
      `<text x="${pos.x.toFixed(1)}" y="${(pos.y + nodeR + 30).toFixed(1)}" class="node-stats">${stats}</text>`,
    ].join("");
  });

  return `<svg viewBox="0 0 ${width} ${height}" role="img" aria-label="Agent graph" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <marker id="arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M0,1 L9,5 L0,9" fill="none" stroke="#78716c" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>
    </marker>
  </defs>
  ${edgeSvg.join("\n  ")}
  ${nodeSvg.join("\n  ")}
</svg>`;
}

function statCard(label: string, value: string): string {
  return `<div class="stat"><div class="stat-value">${esc(value)}</div><div class="stat-label">${esc(label)}</div></div>`;
}

/** Render a trace as a single self-contained HTML document string. */
export function renderTraceHtml(spans: readonly Span[], options: TraceHtmlOptions = {}): string {
  const title = options.title ?? "Glasshouse trace";
  const maxRows = options.maxRows ?? 500;
  const graph = buildAgentGraph(spans);
  const loops = detectLoops(spans, options.loopOptions);
  const attribution = attributeFailure(spans);
  const totals = totalUsage(spans);
  const traceIds = [...new Set(spans.map((span) => span.traceId))];
  const errors = spans.filter((span) => span.status.code === "error").length;

  const stats = [
    statCard("spans", String(spans.length)),
    statCard("agents", String(graph.nodes.length)),
    statCard("traces", String(traceIds.length)),
    statCard("tokens", String(totals.totalTokens)),
    statCard("cost", money(totals.costUsd)),
    statCard("errors", String(errors)),
  ].join("");

  const rows = spans.slice(0, maxRows).map((span) => {
    const statusClass =
      span.status.code === "error" ? "err" : span.status.code === "ok" ? "ok" : "unset";
    const tokens =
      span.usage?.totalTokens ?? (span.usage?.inputTokens ?? 0) + (span.usage?.outputTokens ?? 0);
    return `<tr>
      <td>${esc(span.name)}</td>
      <td><span class="kind">${esc(span.kind)}</span></td>
      <td>${esc(span.agentId ?? "")}</td>
      <td class="num">${esc(span.durationMs)}</td>
      <td class="num">${esc(tokens || "")}</td>
      <td class="num">${span.usage?.costUsd ? esc(money(span.usage.costUsd)) : ""}</td>
      <td><span class="status ${statusClass}">${esc(span.status.code)}</span></td>
    </tr>`;
  });
  const truncatedNote =
    spans.length > maxRows
      ? `<p class="note">Showing ${maxRows} of ${spans.length} spans.</p>`
      : "";

  const loopRows = loops
    .map(
      (loop) =>
        `<li><span class="sev" style="color:${SEVERITY_COLOR[loop.severity]}">${esc(loop.severity)}</span> ${esc(loop.kind)} x${esc(loop.occurrences)}, agents ${esc(loop.agents.join(", "))}</li>`,
    )
    .join("");
  const loopsBlock = loops.length
    ? `<section><h2>Loops</h2><ul class="findings">${loopRows}</ul></section>`
    : "";

  const blameRows = attribution.blames
    .map(
      (blame) =>
        `<li><span class="score">${esc(blame.score.toFixed(2))}</span> ${esc(blame.agentId ?? "(none)")} . ${esc(blame.name)} <span class="reason">${esc(blame.reason)}</span></li>`,
    )
    .join("");
  const attributionBlock = attribution.failed
    ? `<section><h2>Failure attribution</h2>
        <p>Root cause: <strong>${esc(attribution.culpritAgent ?? "(unknown)")}</strong>${
          attribution.rootCause?.message ? `, ${esc(attribution.rootCause.message)}` : ""
        }</p>
        <ul class="findings">${blameRows}</ul></section>`
    : "";

  const integrityRows: string[] = [];
  if (options.auditHead) {
    integrityRows.push(
      `<div><span class="ilabel">audit head</span><code>${esc(options.auditHead)}</code></div>`,
    );
  }
  if (options.signature) {
    integrityRows.push(
      `<div><span class="ilabel">signature</span><code>${esc(options.signature.algorithm)}: ${esc(truncate(options.signature.signature, 44))}</code></div>`,
    );
    if (typeof options.signature.publicKey.x === "string") {
      integrityRows.push(
        `<div><span class="ilabel">public key</span><code>${esc(truncate(options.signature.publicKey.x, 44))}</code></div>`,
      );
    }
  }
  const integrityBlock = integrityRows.length
    ? `<section><h2>Integrity</h2><div class="integrity">${integrityRows.join("")}</div>
        <p class="note">This panel displays the integrity evidence; it does not verify it in the browser. Re-verify offline with the CLI: <code>glasshouse verify snapshot.json --pubkey signer.json</code>. Pinning the signer key proves authorship, not just integrity against the embedded key.</p></section>`
    : `<section><h2>Integrity</h2><p class="note">No audit head or signature attached to this view. Render a sealed snapshot to populate this panel.</p></section>`;

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8"/>
<meta name="viewport" content="width=device-width, initial-scale=1"/>
<title>${esc(title)}</title>
<style>
  :root { color-scheme: light; }
  * { box-sizing: border-box; }
  body { margin: 0; font-family: ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; color: #1c1917; background: #fafaf9; line-height: 1.5; }
  .wrap { max-width: 980px; margin: 0 auto; padding: 32px 24px 64px; }
  header { border-bottom: 1px solid #e7e5e4; padding-bottom: 16px; margin-bottom: 24px; }
  .brand { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12px; letter-spacing: 0.06em; color: #78716c; }
  h1 { font-size: 26px; font-weight: 600; margin: 6px 0 0; }
  h2 { font-size: 15px; font-weight: 700; margin: 28px 0 12px; }
  .sub { color: #78716c; font-size: 13px; margin-top: 4px; }
  .stats { display: flex; flex-wrap: wrap; gap: 10px; margin: 20px 0 8px; }
  .stat { border: 1px solid #d6d3d1; border-radius: 12px; padding: 12px 16px; background: #fff; min-width: 96px; }
  .stat-value { font-size: 22px; font-weight: 600; }
  .stat-label { font-size: 11px; text-transform: uppercase; letter-spacing: 0.04em; color: #78716c; }
  .graph { border: 1px solid #e7e5e4; border-radius: 16px; background: #fff; padding: 8px; margin-top: 8px; }
  svg { width: 100%; height: auto; display: block; }
  .edge { stroke: #78716c; stroke-width: 1.6; }
  .edge-label { fill: #78716c; font-size: 11px; text-anchor: middle; font-family: ui-monospace, monospace; }
  .node-label { fill: #1c1917; font-size: 12px; font-weight: 600; text-anchor: middle; }
  .node-stats { fill: #78716c; font-size: 10px; text-anchor: middle; font-family: ui-monospace, monospace; }
  table { width: 100%; border-collapse: collapse; font-size: 13px; }
  th, td { text-align: left; padding: 7px 10px; border-bottom: 1px solid #f0efed; }
  th { font-size: 11px; text-transform: uppercase; letter-spacing: 0.03em; color: #78716c; }
  td.num { text-align: right; font-family: ui-monospace, monospace; }
  .kind { font-family: ui-monospace, monospace; font-size: 12px; color: #57534e; }
  .status { font-size: 11px; padding: 1px 8px; border-radius: 10px; }
  .status.ok { background: #f0fdf4; color: #15803d; }
  .status.err { background: #fef2f2; color: #dc2626; }
  .status.unset { background: #f5f5f4; color: #78716c; }
  .findings { list-style: none; padding: 0; margin: 0; font-size: 13px; }
  .findings li { padding: 5px 0; border-bottom: 1px solid #f0efed; }
  .sev, .score { font-family: ui-monospace, monospace; font-weight: 700; margin-right: 6px; }
  .reason { color: #78716c; }
  .integrity { font-family: ui-monospace, monospace; font-size: 12px; }
  .integrity > div { padding: 4px 0; }
  .ilabel { display: inline-block; width: 92px; color: #78716c; }
  code { font-family: ui-monospace, monospace; background: #f5f5f4; padding: 1px 4px; border-radius: 4px; }
  .note { color: #78716c; font-size: 12px; }
  .empty { color: #78716c; padding: 24px; text-align: center; }
  footer { margin-top: 40px; border-top: 1px solid #e7e5e4; padding-top: 16px; color: #78716c; font-size: 12px; }
</style>
</head>
<body>
<div class="wrap">
  <header>
    <div class="brand">@takk/glasshouse</div>
    <h1>${esc(title)}</h1>
    <div class="sub">${esc(traceIds.length === 1 ? (traceIds[0] ?? "") : `${traceIds.length} traces`)}</div>
  </header>
  <div class="stats">${stats}</div>
  <section><h2>Agent graph</h2><div class="graph">${renderGraphSvg(graph)}</div></section>
  ${attributionBlock}
  ${loopsBlock}
  <section><h2>Spans</h2>
    <table>
      <thead><tr><th>name</th><th>kind</th><th>agent</th><th>ms</th><th>tokens</th><th>cost</th><th>status</th></tr></thead>
      <tbody>${rows.join("")}</tbody>
    </table>
    ${truncatedNote}
  </section>
  ${integrityBlock}
  <footer>Rendered offline by Glasshouse. Reads spans only, never orchestrates. No runtime dependencies.</footer>
</div>
</body>
</html>`;
}
