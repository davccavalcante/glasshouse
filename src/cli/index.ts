#!/usr/bin/env node
/**
 * The `glasshouse` command-line interface. It reads a trace file (a JSON array of
 * spans, as written by the file exporter) and renders the agent graph, builds a
 * self-contained HTML view, detects loops, attributes failure, verifies a trace
 * end to end (per-span hashes, the audit chain, and the Ed25519 signature),
 * converts to OTLP, or prints totals. `keygen` mints an Ed25519 signing key pair.
 * Exit codes are stable: 0 success, 2 usage error, 10 file not found, 20 invalid
 * input, 21 verification failed.
 */

import { promises as fs } from "node:fs";
import { attributeFailure } from "../attribution/index.js";
import { type AuditEntry, verifyChain } from "../audit/index.js";
import { buildAgentGraph, findCycles, toDot, toMermaid } from "../graph/index.js";
import { renderTraceHtml } from "../html/index.js";
import { detectLoops } from "../loops/index.js";
import { toOtlpExport } from "../otel/index.js";
import {
  generateSigningKeyPair,
  type Jwk,
  keyFingerprint,
  type SignedSnapshot,
  verifySnapshotSignature,
  verifyWithKey,
} from "../signing/index.js";
import { totalUsage, verifySpanHash } from "../span/index.js";
import type { Span } from "../types.js";

const VERSION = "1.0.0";

const HELP = `glasshouse ${VERSION}, observability and a transparent agent graph for Massive Intelligence (IM) swarms.

Usage:
  glasshouse <command> [options]

Commands:
  graph <file>        Build the agent graph from a trace file.
                      Options: --mermaid (default), --dot, --json
  view <file>         Render a self-contained HTML trace viewer. A sealed snapshot
                      populates the integrity panel with its signature and audit head.
                      Options: --out <file.html> (default: stdout)
  loops <file>        Detect runtime loops (repeats and ping-pong).
  attribute <file>    Attribute a failed trace to a root-cause span and agent.
  verify <file>       Verify a trace end to end. Accepts a spans array or a sealed
                      snapshot (checks the Ed25519 signature and per-span hashes).
                      Options: --audit <chain.json> to also verify the audit chain;
                      --pubkey <jwk.json> to pin the signer key (proves authorship,
                      not just integrity against the embedded key).
  otel <file>         Convert the trace file to an OTLP/JSON export envelope.
  stats <file>        Print span counts, token usage and cost totals.
  keygen              Generate an Ed25519 signing key pair (JWK), printed as JSON.

Options:
  -h, --help          Show this help.
  -v, --version       Print the version.

A trace file is a JSON array of Glasshouse spans (from the file exporter), or a
sealed snapshot from sealedSnapshot(). An audit file is a JSON array of audit
entries from auditTrail().
`;

class CliError extends Error {
  readonly code: number;
  constructor(code: number, message: string) {
    super(message);
    this.code = code;
  }
}

function flagValue(args: string[], name: string): string | undefined {
  const index = args.indexOf(name);
  if (index < 0 || index + 1 >= args.length) {
    return undefined;
  }
  return args[index + 1];
}

function positional(args: string[]): string | undefined {
  return args.find((arg) => !arg.startsWith("-"));
}

async function loadJson(file: string | undefined): Promise<unknown> {
  if (!file) {
    throw new CliError(2, "Expected a file path.");
  }
  let raw: string;
  try {
    raw = await fs.readFile(file, "utf8");
  } catch {
    throw new CliError(10, `File not found: ${file}`);
  }
  try {
    return JSON.parse(raw);
  } catch {
    throw new CliError(20, `File is not valid JSON: ${file}`);
  }
}

async function loadSpans(file: string | undefined): Promise<Span[]> {
  const parsed = await loadJson(file);
  if (!Array.isArray(parsed)) {
    throw new CliError(20, "Trace file must be a JSON array of spans.");
  }
  return parsed as Span[];
}

interface SealedFile {
  readonly snapshot: { readonly spans?: Span[]; readonly auditHead?: string };
  readonly signature: string;
  readonly algorithm: string;
  readonly publicKey: unknown;
}

function isSealedSnapshot(value: unknown): value is SealedFile {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    "snapshot" in value &&
    "signature" in value &&
    "algorithm" in value &&
    "publicKey" in value
  );
}

async function cmdGraph(args: string[]): Promise<number> {
  const spans = await loadSpans(positional(args));
  const graph = buildAgentGraph(spans);
  if (args.includes("--json")) {
    console.log(JSON.stringify(graph, null, 2));
  } else if (args.includes("--dot")) {
    console.log(toDot(graph));
  } else {
    console.log(toMermaid(graph));
  }
  const cycles = findCycles(graph);
  if (cycles.length > 0) {
    console.error(`Warning: ${cycles.length} cycle(s) detected in the agent graph.`);
  }
  return 0;
}

async function cmdView(args: string[]): Promise<number> {
  const parsed = await loadJson(positional(args));
  const out = flagValue(args, "--out");
  let html: string;
  let spanCount: number;
  if (isSealedSnapshot(parsed)) {
    const spans = parsed.snapshot.spans ?? [];
    spanCount = spans.length;
    html = renderTraceHtml(spans, {
      ...(typeof parsed.snapshot.auditHead === "string"
        ? { auditHead: parsed.snapshot.auditHead }
        : {}),
      signature: {
        algorithm: parsed.algorithm,
        signature: parsed.signature,
        publicKey: parsed.publicKey as Jwk,
      },
    });
  } else if (Array.isArray(parsed)) {
    spanCount = parsed.length;
    html = renderTraceHtml(parsed as Span[]);
  } else {
    throw new CliError(20, "view expects a JSON array of spans or a sealed snapshot.");
  }
  if (out) {
    await fs.writeFile(out, html, "utf8");
    console.log(`Wrote ${out} (${spanCount} span(s)).`);
  } else {
    console.log(html);
  }
  return 0;
}

async function cmdLoops(args: string[]): Promise<number> {
  const spans = await loadSpans(positional(args));
  console.log(JSON.stringify(detectLoops(spans), null, 2));
  return 0;
}

async function cmdAttribute(args: string[]): Promise<number> {
  const spans = await loadSpans(positional(args));
  console.log(JSON.stringify(attributeFailure(spans), null, 2));
  return 0;
}

async function verifySpanHashes(spans: readonly Span[]): Promise<number> {
  let invalid = 0;
  for (const span of spans) {
    if (!(await verifySpanHash(span))) {
      invalid += 1;
      console.error(`Hash mismatch: span ${span.spanId} (${span.name}).`);
    }
  }
  return invalid;
}

async function cmdVerify(args: string[]): Promise<number> {
  const parsed = await loadJson(positional(args));
  const auditFile = flagValue(args, "--audit");
  let failures = 0;
  let spanCount = 0;
  let signatureChecked = false;

  if (isSealedSnapshot(parsed)) {
    signatureChecked = true;
    const signed = parsed as unknown as SignedSnapshot;
    const embeddedFp = await keyFingerprint(parsed.publicKey as Jwk);
    const pubkeyFile = flagValue(args, "--pubkey");
    if (pubkeyFile) {
      const trusted = (await loadJson(pubkeyFile)) as Jwk;
      const trustedFp = await keyFingerprint(trusted);
      if (await verifyWithKey(signed, trusted)) {
        console.log(`Ed25519 signature: valid against pinned key ${trustedFp}.`);
      } else {
        console.error(`Ed25519 signature: INVALID against pinned key ${trustedFp}.`);
        failures += 1;
      }
      if (trustedFp !== embeddedFp) {
        console.error(
          `Warning: the snapshot's embedded key ${embeddedFp} differs from the pinned key ${trustedFp}.`,
        );
      }
    } else {
      if (await verifySnapshotSignature(signed)) {
        console.log(`Ed25519 signature: valid (self-asserted key ${embeddedFp}).`);
      } else {
        console.error("Ed25519 signature: INVALID.");
        failures += 1;
      }
      console.log(
        "Trust note: this verifies integrity against the key embedded in the snapshot, not authorship. To prove who signed it, pin the signer's public key with --pubkey <jwk.json>.",
      );
    }
    const spans = parsed.snapshot.spans ?? [];
    spanCount = spans.length;
    failures += await verifySpanHashes(spans);
    if (typeof parsed.snapshot.auditHead === "string") {
      console.log(`Audit head: ${parsed.snapshot.auditHead}`);
    }
  } else if (Array.isArray(parsed)) {
    spanCount = parsed.length;
    failures += await verifySpanHashes(parsed as Span[]);
  } else {
    throw new CliError(20, "verify expects a JSON array of spans or a sealed snapshot.");
  }

  let auditChecked = false;
  if (auditFile) {
    auditChecked = true;
    const entries = await loadJson(auditFile);
    if (!Array.isArray(entries)) {
      throw new CliError(20, "--audit expects a JSON array of audit entries.");
    }
    const result = await verifyChain(entries as AuditEntry[]);
    if (result.valid) {
      console.log(`Audit chain: valid (${entries.length} entries).`);
    } else {
      console.error(`Audit chain: BROKEN at index ${result.brokenAt} (${result.reason}).`);
      failures += 1;
    }
  }

  if (failures > 0) {
    console.error("Verification failed.");
    return 21;
  }
  const parts = [`${spanCount} span hash(es)`];
  if (signatureChecked) {
    parts.push("signature");
  }
  if (auditChecked) {
    parts.push("audit chain");
  }
  console.log(`Verification passed: ${parts.join(" + ")} verified.`);
  return 0;
}

async function cmdOtel(args: string[]): Promise<number> {
  const spans = await loadSpans(positional(args));
  console.log(JSON.stringify(toOtlpExport(spans), null, 2));
  return 0;
}

async function cmdStats(args: string[]): Promise<number> {
  const spans = await loadSpans(positional(args));
  const usage = totalUsage(spans);
  const traces = new Set(spans.map((span) => span.traceId));
  const errors = spans.filter((span) => span.status.code === "error").length;
  console.log(
    JSON.stringify(
      {
        spans: spans.length,
        traces: traces.size,
        errors,
        inputTokens: usage.inputTokens,
        outputTokens: usage.outputTokens,
        totalTokens: usage.totalTokens,
        costUsd: usage.costUsd,
      },
      null,
      2,
    ),
  );
  return 0;
}

async function cmdKeygen(): Promise<number> {
  console.log(JSON.stringify(await generateSigningKeyPair(), null, 2));
  return 0;
}

async function main(argv: string[]): Promise<number> {
  const [command, ...rest] = argv;
  switch (command) {
    case undefined:
    case "-h":
    case "--help":
      console.log(HELP);
      return 0;
    case "-v":
    case "--version":
      console.log(VERSION);
      return 0;
    case "graph":
      return cmdGraph(rest);
    case "view":
      return cmdView(rest);
    case "loops":
      return cmdLoops(rest);
    case "attribute":
      return cmdAttribute(rest);
    case "verify":
      return cmdVerify(rest);
    case "otel":
      return cmdOtel(rest);
    case "stats":
      return cmdStats(rest);
    case "keygen":
      return cmdKeygen();
    default:
      console.error(`Unknown command: ${command}\n`);
      console.log(HELP);
      return 2;
  }
}

main(process.argv.slice(2))
  .then((code) => {
    process.exitCode = code;
  })
  .catch((error: unknown) => {
    if (error instanceof CliError) {
      console.error(error.message);
      process.exitCode = error.code;
    } else {
      console.error(error instanceof Error ? error.message : String(error));
      process.exitCode = 20;
    }
  });
