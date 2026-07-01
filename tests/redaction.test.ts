import { describe, expect, it } from "vitest";
import { defaultRedactionPolicy, redactSpan, redactSpans } from "../src/redaction/index.js";
import { verifySpanHash } from "../src/span/index.js";
import { makeSpan } from "./helpers.js";

describe("redaction", () => {
  it("redacts credential keys and hashes identity keys by default", async () => {
    const span = await makeSpan({
      name: "call",
      attributes: { api_key: "sk-secret", user_email: "a@b.com", model: "gpt" },
    });
    const redacted = await redactSpan(span, defaultRedactionPolicy());
    expect(redacted.attributes.api_key).toBe("[redacted]");
    expect(redacted.attributes.user_email).toMatch(/^sha256:/);
    expect(redacted.attributes.model).toBe("gpt");
    expect(await verifySpanHash(redacted)).toBe(true);
  });

  it("applies the partial action", async () => {
    const span = await makeSpan({
      name: "x",
      attributes: { token: "abcdefgh" },
    });
    const redacted = await redactSpan(span, {
      rules: [{ key: /token/, action: "partial" }],
      partialKeep: 2,
    });
    expect(redacted.attributes.token).toBe("ab...gh");
  });

  it("redacts scalar values inside arrays and across many spans", async () => {
    const span = await makeSpan({
      name: "x",
      attributes: { secrets: ["sk-1", "sk-2"] },
    });
    const [redacted] = await redactSpans([span], {
      rules: [{ key: /secrets/, action: "redact" }],
    });
    expect(redacted?.attributes.secrets).toEqual(["[redacted]", "[redacted]"]);
  });

  it("matches by value when no key rule applies", async () => {
    const span = await makeSpan({
      name: "x",
      attributes: { note: "contains sk-live-123 token" },
    });
    const redacted = await redactSpan(span, {
      rules: [{ value: /sk-live/, action: "redact" }],
    });
    expect(redacted.attributes.note).toBe("[redacted]");
  });
});
