import { describe, expect, it } from "vitest";
import { AuditChain, type AuditEntry, GENESIS_HASH, verifyChain } from "../src/audit/index.js";
import { makeSpan } from "./helpers.js";

let tick = 0;
const clock = () => 1000 + tick++;

describe("AuditChain", () => {
  it("links spans into a verifiable chain", async () => {
    const chain = new AuditChain({ clock });
    const a = await makeSpan({ name: "a" });
    const b = await makeSpan({ name: "b" });
    const first = await chain.append(a);
    const second = await chain.append(b);
    expect(first.previousHash).toBe(GENESIS_HASH);
    expect(second.previousHash).toBe(first.hash);
    expect(chain.length).toBe(2);
    expect(chain.head).toBe(second.hash);
    expect((await verifyChain(chain.entries)).valid).toBe(true);
  });

  it("detects a tampered entry", async () => {
    const chain = new AuditChain({ clock });
    await chain.append(await makeSpan({ name: "a" }));
    await chain.append(await makeSpan({ name: "b" }));
    await chain.append(await makeSpan({ name: "c" }));
    const tampered: AuditEntry[] = chain.entries.map((entry, index) =>
      index === 1 ? { ...entry, spanHash: "deadbeef" } : entry,
    );
    const result = await verifyChain(tampered);
    expect(result.valid).toBe(false);
    expect(result.brokenAt).toBe(1);
  });

  it("stays valid under concurrent appends", async () => {
    const chain = new AuditChain({ clock });
    const spans = await Promise.all(
      Array.from({ length: 8 }, (_, i) => makeSpan({ name: `s${i}` })),
    );
    await Promise.all(spans.map((span) => chain.append(span)));
    expect(chain.length).toBe(8);
    const verification = await verifyChain(chain.entries);
    expect(verification.valid).toBe(true);
    chain.entries.forEach((entry, index) => {
      expect(entry.index).toBe(index);
    });
  });
});
