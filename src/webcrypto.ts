/**
 * The single point where Glasshouse touches cryptography, and it does so only
 * through the Web Crypto API exposed on `globalThis.crypto`. There is no
 * `node:crypto` import here, which is what keeps the core node-free and lets the
 * same code run on Node, Bun, Deno, Cloudflare Workers, Vercel Edge and the
 * browser. The `webcrypto` import below is type-only and erased at build time.
 */

import type { webcrypto } from "node:crypto";
import { GlasshouseError } from "./errors.js";

const encoder = new TextEncoder();
const HEX: string[] = Array.from({ length: 256 }, (_, i) => i.toString(16).padStart(2, "0"));

function getCrypto(): webcrypto.Crypto {
  const candidate = (globalThis as { crypto?: webcrypto.Crypto }).crypto;
  if (!candidate?.subtle) {
    throw new GlasshouseError(
      "unsupported",
      "Web Crypto API (globalThis.crypto.subtle) is not available in this runtime. Node 20+, Bun, Deno, Workers and modern browsers all provide it.",
    );
  }
  return candidate;
}

/** UTF-8 encode a string to bytes. */
export function utf8Bytes(input: string): Uint8Array {
  return encoder.encode(input);
}

/** Lowercase hex encoding of a byte array. */
export function bytesToHex(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i += 1) {
    out += HEX[bytes[i] as number];
  }
  return out;
}

/** Decode a lowercase or uppercase hex string to bytes. */
export function hexToBytes(hex: string): Uint8Array {
  if (hex.length % 2 !== 0) {
    throw new GlasshouseError("invalid_input", "Hex string must have an even length.");
  }
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i += 1) {
    const byte = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
    if (Number.isNaN(byte)) {
      throw new GlasshouseError("invalid_input", `Invalid hex byte at offset ${i * 2}.`);
    }
    out[i] = byte;
  }
  return out;
}

/** Fill a fresh byte array with cryptographically strong random bytes. */
export function randomBytes(length: number): Uint8Array {
  const out = new Uint8Array(length);
  getCrypto().getRandomValues(out);
  return out;
}

/**
 * Copy bytes into a fresh, plain `ArrayBuffer`-backed view. Web Crypto rejects
 * `SharedArrayBuffer`-backed views at the type level, so this normalizes any
 * input (including subarray views) into an accepted `BufferSource`.
 */
export function toBufferSource(bytes: Uint8Array): Uint8Array<ArrayBuffer> {
  const copy = new Uint8Array(new ArrayBuffer(bytes.byteLength));
  copy.set(bytes);
  return copy;
}

/** SHA-256 of a string or byte array, returned as lowercase hex. */
export async function sha256Hex(input: string | Uint8Array): Promise<string> {
  const data = typeof input === "string" ? encoder.encode(input) : input;
  const digest = await getCrypto().subtle.digest("SHA-256", toBufferSource(data));
  return bytesToHex(new Uint8Array(digest));
}

/** Base64url encode bytes without padding. */
export function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i] as number);
  }
  const base64 = btoa(binary);
  return base64.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** Decode a base64url string (with or without padding) to bytes. */
export function base64UrlToBytes(input: string): Uint8Array {
  const normalized = input.replace(/-/g, "+").replace(/_/g, "/");
  const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, "=");
  const binary = atob(padded);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

/** Expose the validated Web Crypto handle for the signing module. */
export function subtleCrypto(): webcrypto.SubtleCrypto {
  return getCrypto().subtle;
}
