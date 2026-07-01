import { describe, expect, it } from "vitest";
import { createGlasshouse } from "../src/glasshouse/index.js";
import { renderTraceHtml } from "../src/html/index.js";
import { generateSigningKeyPair, signSnapshot } from "../src/signing/index.js";
import { makeSpan, sid } from "./helpers.js";

describe("renderTraceHtml", () => {
  it("renders a self-contained HTML document with the graph and stats", async () => {
    const spans = [
      await makeSpan({ name: "plan", spanId: sid(1), agentId: "orchestrator" }),
      await makeSpan({
        name: "fix",
        spanId: sid(2),
        parentSpanId: sid(1),
        agentId: "fixer",
        usage: { inputTokens: 10, outputTokens: 5, costUsd: 0.001 },
      }),
    ];
    const html = renderTraceHtml(spans, { title: "My trace" });
    expect(html.startsWith("<!doctype html>")).toBe(true);
    expect(html).toContain("My trace");
    expect(html).toContain("Agent graph");
    expect(html).toContain("<svg");
    expect(html).toContain("orchestrator");
    expect(html).toContain("fixer");
    expect(html).toContain("</html>");
  });

  it("escapes a malicious agent id and span name (no injection)", async () => {
    const span = await makeSpan({
      name: "<img src=x onerror=alert(1)>",
      agentId: 'evil"</script>',
    });
    const html = renderTraceHtml([span]);
    expect(html).not.toContain("<img src=x onerror=alert(1)>");
    expect(html).not.toContain("</script>evil");
    expect(html).toContain("&lt;img src=x");
    expect(html).toContain("evil&quot;&lt;/script&gt;");
  });

  it("shows an integrity panel with a signature and audit head", async () => {
    const span = await makeSpan({ name: "x" });
    const { publicKey } = await generateSigningKeyPair();
    const html = renderTraceHtml([span], {
      auditHead: "a".repeat(64),
      signature: { algorithm: "Ed25519", signature: "c2lnbmF0dXJl", publicKey },
    });
    expect(html).toContain("Integrity");
    expect(html).toContain("Ed25519");
    expect(html).toContain("a".repeat(64));
  });

  it("handles an empty trace", () => {
    const html = renderTraceHtml([]);
    expect(html).toContain("No agents in this trace.");
  });

  it("attaches the audit head through the facade toHtml", async () => {
    const gh = createGlasshouse({ audit: true });
    await gh.observe("plan", () => {}, { kind: "agent", agentId: "orchestrator" });
    const html = gh.toHtml();
    expect(html).toContain("Agent graph");
    expect(html).toContain("orchestrator");
    expect(html).toContain("audit head");
  });

  it("round-trips a sealed snapshot for offline verification context", async () => {
    const gh = createGlasshouse({ audit: true });
    await gh.observe("plan", () => {}, { kind: "agent", agentId: "orchestrator" });
    const { publicKey, privateKey } = await generateSigningKeyPair();
    const sealed = await signSnapshot(gh.snapshot(), privateKey, publicKey);
    const html = renderTraceHtml(sealed.snapshot.spans, {
      signature: {
        algorithm: sealed.algorithm,
        signature: sealed.signature,
        publicKey: sealed.publicKey,
      },
    });
    expect(html).toContain("Ed25519");
    expect(html).toContain("glasshouse verify");
  });
});
