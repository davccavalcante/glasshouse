// Export a trace as OpenTelemetry OTLP/JSON, the shape every collector accepts,
// and redact secrets before it leaves the box. The gen_ai.* attributes are
// filled in from the span's model and token usage.
// Run: node examples/05-otel-export.mjs

import { createGlasshouse, defaultRedactionPolicy, redactSpans } from "../dist/index.js";
import { toOtlpExport } from "../dist/otel/index.js";

const gh = createGlasshouse();
await gh.observe(
  "chat",
  (span) => {
    span
      .setModel("claude-mini", "anthropic")
      .setUsage({ inputTokens: 320, outputTokens: 140, costUsd: 0.005 })
      .setAttribute("api_key", "sk-super-secret")
      .setAttribute("gen_ai.prompt", "summarize the incident");
  },
  { kind: "llm", agentId: "summarizer" },
);

const safe = await redactSpans(gh.spans, defaultRedactionPolicy());
const otlp = toOtlpExport(safe, { serviceName: "incident-bot" });
const span = otlp.resourceSpans[0].scopeSpans[0].spans[0];

console.log(
  "Resource:",
  otlp.resourceSpans[0].resource.attributes.find((a) => a.key === "service.name").value.stringValue,
);
console.log("Span name:", span.name, "kind:", span.kind);
console.log(
  "gen_ai attributes present:",
  span.attributes
    .filter((a) => a.key.startsWith("gen_ai."))
    .map((a) => a.key)
    .join(", "),
);
console.log(
  "api_key attribute:",
  span.attributes.find((a) => a.key === "api_key")?.value.stringValue,
);
