import { describe, expect, it } from "vitest";
import {
  base64UrlToBytes,
  bytesToBase64Url,
  bytesToHex,
  hexToBytes,
  randomBytes,
  sha256Hex,
  utf8Bytes,
} from "../src/webcrypto.js";

describe("webcrypto helpers", () => {
  it("round-trips hex", () => {
    const bytes = new Uint8Array([0, 15, 16, 255]);
    expect(bytesToHex(bytes)).toBe("000f10ff");
    expect([...hexToBytes("000f10ff")]).toEqual([0, 15, 16, 255]);
  });

  it("rejects malformed hex", () => {
    expect(() => hexToBytes("abc")).toThrow(/even length/);
    expect(() => hexToBytes("zz")).toThrow(/Invalid hex/);
  });

  it("round-trips base64url without padding", () => {
    const bytes = utf8Bytes("hello world?>");
    const encoded = bytesToBase64Url(bytes);
    expect(encoded).not.toContain("=");
    expect([...base64UrlToBytes(encoded)]).toEqual([...bytes]);
  });

  it("hashes deterministically with SHA-256", async () => {
    const a = await sha256Hex("glasshouse");
    const b = await sha256Hex(utf8Bytes("glasshouse"));
    expect(a).toBe(b);
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(await sha256Hex("other")).not.toBe(a);
  });

  it("produces random bytes of the requested length", () => {
    expect(randomBytes(8)).toHaveLength(8);
    expect(randomBytes(0)).toHaveLength(0);
  });
});
