/**
 * Ed25519 signing of trace snapshots over Web Crypto. An exported trace can be
 * proven to come from the holder of the private key and to be unaltered in
 * transit between stores or infrastructures. There is no `node:crypto` here; the
 * `Jwk` type is imported type-only and erased at build, keeping the surface
 * runnable on the edge and in the browser.
 */

import type { webcrypto } from "node:crypto";
import { canonicalStringify } from "../canonical.js";
import { GlasshouseError } from "../errors.js";
import {
  base64UrlToBytes,
  bytesToBase64Url,
  sha256Hex,
  subtleCrypto,
  toBufferSource,
  utf8Bytes,
} from "../webcrypto.js";

export type Jwk = webcrypto.JsonWebKey;

/**
 * A short, stable fingerprint of a public JWK: the first 16 hex characters of
 * the SHA-256 of its canonical form. Two callers can compare fingerprints to
 * confirm they hold the same signer key without exchanging the full JWK, which
 * is what turns a self-asserted embedded key into pinned, out-of-band trust.
 */
export async function keyFingerprint(jwk: Jwk): Promise<string> {
  return (await sha256Hex(canonicalStringify(jwk))).slice(0, 16);
}

const ALGORITHM = "Ed25519" as const;

export interface SigningKeyPair {
  readonly publicKey: Jwk;
  readonly privateKey: Jwk;
}

export interface SignedSnapshot<T = unknown> {
  readonly snapshot: T;
  readonly signature: string;
  readonly algorithm: typeof ALGORITHM;
  readonly publicKey: Jwk;
}

/** Generate a fresh Ed25519 key pair, exported as JWKs. */
export async function generateSigningKeyPair(): Promise<SigningKeyPair> {
  const subtle = subtleCrypto();
  const pair = (await subtle.generateKey({ name: ALGORITHM }, true, [
    "sign",
    "verify",
  ])) as unknown as webcrypto.CryptoKeyPair;
  const publicKey = (await subtle.exportKey("jwk", pair.publicKey)) as Jwk;
  const privateKey = (await subtle.exportKey("jwk", pair.privateKey)) as Jwk;
  return { publicKey, privateKey };
}

async function importKey(jwk: Jwk, usage: "sign" | "verify"): Promise<webcrypto.CryptoKey> {
  try {
    return await subtleCrypto().importKey("jwk", jwk, { name: ALGORITHM }, false, [usage]);
  } catch (error) {
    throw new GlasshouseError("invalid_input", "Failed to import Ed25519 JWK.", {
      cause: error instanceof Error ? error.message : String(error),
    });
  }
}

/** Sign a snapshot with a private JWK, returning the snapshot, signature and public key. */
export async function signSnapshot<T>(
  snapshot: T,
  privateKey: Jwk,
  publicKey: Jwk,
): Promise<SignedSnapshot<T>> {
  const key = await importKey(privateKey, "sign");
  const data = toBufferSource(utf8Bytes(canonicalStringify(snapshot)));
  const signature = await subtleCrypto().sign({ name: ALGORITHM }, key, data);
  return {
    snapshot,
    signature: bytesToBase64Url(new Uint8Array(signature)),
    algorithm: ALGORITHM,
    publicKey,
  };
}

/** Verify a signed snapshot against a specific public JWK. */
export async function verifyWithKey(signed: SignedSnapshot, publicKey: Jwk): Promise<boolean> {
  if (signed.algorithm !== ALGORITHM) {
    return false;
  }
  const key = await importKey(publicKey, "verify");
  const data = toBufferSource(utf8Bytes(canonicalStringify(signed.snapshot)));
  const signature = toBufferSource(base64UrlToBytes(signed.signature));
  return subtleCrypto().verify({ name: ALGORITHM }, key, signature, data);
}

/** Verify a signed snapshot against the public key embedded in it. */
export async function verifySnapshotSignature(signed: SignedSnapshot): Promise<boolean> {
  return verifyWithKey(signed, signed.publicKey);
}
