import { describe, expect, it } from "vitest";
import {
  generateSigningKeyPair,
  keyFingerprint,
  signSnapshot,
  verifySnapshotSignature,
  verifyWithKey,
} from "../src/signing/index.js";

describe("signing", () => {
  it("signs and verifies a snapshot", async () => {
    const { publicKey, privateKey } = await generateSigningKeyPair();
    const signed = await signSnapshot({ traceId: "abc", spanCount: 3 }, privateKey, publicKey);
    expect(signed.algorithm).toBe("Ed25519");
    expect(await verifySnapshotSignature(signed)).toBe(true);
  });

  it("rejects a tampered snapshot", async () => {
    const { publicKey, privateKey } = await generateSigningKeyPair();
    const signed = await signSnapshot({ value: 1 }, privateKey, publicKey);
    const tampered = { ...signed, snapshot: { value: 2 } };
    expect(await verifySnapshotSignature(tampered)).toBe(false);
  });

  it("rejects verification with a different key", async () => {
    const first = await generateSigningKeyPair();
    const second = await generateSigningKeyPair();
    const signed = await signSnapshot({ ok: true }, first.privateKey, first.publicKey);
    expect(await verifyWithKey(signed, second.publicKey)).toBe(false);
  });

  it("is order-independent over snapshot keys", async () => {
    const { publicKey, privateKey } = await generateSigningKeyPair();
    const signed = await signSnapshot({ b: 2, a: 1 }, privateKey, publicKey);
    const reordered = { ...signed, snapshot: { a: 1, b: 2 } };
    expect(await verifySnapshotSignature(reordered)).toBe(true);
  });

  it("fingerprints a key deterministically and distinguishes different keys", async () => {
    const first = await generateSigningKeyPair();
    const second = await generateSigningKeyPair();
    const fp = await keyFingerprint(first.publicKey);
    expect(fp).toMatch(/^[0-9a-f]{16}$/);
    expect(await keyFingerprint(first.publicKey)).toBe(fp);
    expect(await keyFingerprint(second.publicKey)).not.toBe(fp);
  });
});
