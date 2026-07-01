# @takk/glasshouse - Technical Specification

**Version:** 1.0.0
**Status:** Stable
**License:** Apache-2.0

This document is the binding contract between `@takk/glasshouse` and its consumers. Behavior described here is covered by SemVer: breaking changes require a major version bump and a deprecation cycle (see [SEMVER POLICY](#52-semver-policy)).

---

## 1. Purpose

Glasshouse is a universal, zero-runtime-dependency library and CLI that turns the opaque work of a Massive Intelligence (IM) swarm into finished, tamper-evident spans, and on top of those spans draws the transparent agent graph that names who did what, at what cost, and where it went wrong. It treats each agent and model call as a unit of traced work, so that a multi-agent turn is something you can render, diff, audit, and verify, on infrastructure you control. It does this by, transparently:

- **Tracing** running work into immutable spans, each one a node in a trace tree, aligned with the OpenTelemetry GenAI semantic conventions so a Glasshouse trace maps cleanly to OTLP.
- **Sealing** every span with a SHA-256 content hash over its canonical content, which makes a span tamper-evident on its own and lets an audit chain link spans together.
- **Aggregating** the spans of a trace into the swarm's agents, drawing an edge wherever work crossed from one agent to another, renderable to JSON, Mermaid, or Graphviz DOT.
- **Detecting** drift on a live span feed with streaming, O(1) detectors, runtime loops in the order spans actually ran, and the root-cause span and agent behind a failed trace.
- **Routing** alerts to one of thirteen channel kinds above a severity threshold, and keeping trace volume affordable with deterministic head sampling, a rate limiter, and tail keep-on-error sampling.
- **Redacting** secrets and personal data out of spans before they leave your infrastructure, then proving the export with a hash-chained audit log and an Ed25519-signed snapshot.

It is library-shaped, not service-shaped. There is no central server, no SaaS dependency, no SDK lock-in. The core never reaches the network on its own; the only outbound calls are the ones an exporter or alert channel you configure makes to an endpoint you choose. The single point that touches cryptography speaks Web Crypto, never `node:crypto`, which keeps the core node-free and runnable in Node, edge runtimes, and the browser. It is the open observability and audit layer for Massive Intelligence (IM) systems.

---

## 2. Public surface

### 2.1 Entry points

The package ships seventeen functional exports, the node-free root aggregate plus sixteen subpaths, alongside `./package.json`, each with separate `import` (ESM) and `require` (CJS) conditions and matching `.d.ts` / `.d.cts` files:

| Subpath | Use |
|---|---|
| `.` | The node-free aggregate barrel: the tracer, span model, OTLP, graph, drift, attribution, loops, alerts, sampling, redaction, audit, signing, MCP, the Glasshouse facade, and all types |
| `./span` | `createSpan`, `hashSpan`, `verifySpanHash`, `findSpan`, `childrenOf`, `rootSpans`, `buildSpanTree`, `totalUsage`, `SpanNode` |
| `./tracer` | `Tracer`, `LiveSpan`, `SpanExporter`, `InMemorySpanExporter`, `TracerOptions`, `StartSpanOptions` |
| `./otel` | `toOtlpSpan`, `fromOtlpSpan`, `toOtlpExport`, `genAiAttributes`, `GEN_AI`, `GLASSHOUSE_SPAN_KIND`, and the OTLP/JSON types |
| `./graph` | `buildAgentGraph`, `findCycles`, `hasCycle`, `toMermaid`, `toDot`, `UNATTRIBUTED`, `AgentGraph`, `AgentNode`, `AgentEdge` |
| `./drift` | `RunningStats`, `ZScoreDriftDetector`, `EwmaDetector`, `PageHinkleyDetector`, `populationStabilityIndex`, `psiSeverity`, `DriftVerdict` |
| `./attribution` | `attributeFailure`, `FailureAttribution`, `SpanBlame`, `RootCause` |
| `./loops` | `detectLoops`, `LoopFinding`, `LoopKind`, `LoopOptions` |
| `./alerts` | `AlertDispatcher`, the thirteen channel factories, `ALERT_CHANNEL_KINDS`, `Alert`, `AlertChannel`, `AlertDeliveryResult` |
| `./sampling` | `RatioSampler`, `AlwaysSampler`, `NeverSampler`, `RateLimitSampler`, `tailSample`, `bernoulli`, `Sampler`, `SamplingDecision` |
| `./redaction` | `redactSpan`, `redactSpans`, `defaultRedactionPolicy`, `RedactionPolicy`, `RedactionRule`, `RedactionAction` |
| `./audit` | `AuditChain`, `verifyChain`, `hashEntry`, `GENESIS_HASH`, `AuditEntry`, `ChainVerification` |
| `./signing` | `generateSigningKeyPair`, `signSnapshot`, `verifyWithKey`, `verifySnapshotSignature`, `Jwk`, `SignedSnapshot`, `SigningKeyPair` |
| `./mcp` | `createTraceTools`, `createTraceTool`, `createGraphTool`, `createQueryTool`, `createTraceResource`, `McpToolDefinition`, `McpResourceDefinition` |
| `./glasshouse` | `Glasshouse`, `createGlasshouse`, `GlasshouseOptions`, `TraceSnapshot`, the facade |
| `./edge` | `otlpHttpExporter`, `fetchSpanExporter`, the edge HTTP exporters over `fetch` (node-free) |
| `./node` | `fileSpanExporter`, `readTraceFile`, `fileAlertChannel`, the only Node-only entry |
| `./package.json` | Manifest access for tooling |

A `glasshouse` binary is exposed via `package.json#bin -> dist/cli/index.js`.

### 2.2 Core API

#### `class Glasshouse`

The facade most callers hold. Construct it, then `observe` work into spans and read the agent graph, loops, attribution, totals, the audit chain, OTLP, and signed snapshots off those spans.

```ts
interface GlasshouseOptions {
  clock?: Clock;                          // injectable epoch-ms source; defaults to Date.now
  random?: RandomSource;                  // injectable random bytes; defaults to Web Crypto
  exporters?: readonly SpanExporter[];    // sinks that receive spans as they finish
  audit?: boolean;                        // maintain a tamper-evident audit chain; default false
  dispatcher?: AlertDispatcher;           // used by alert(); defaults to an empty dispatcher
}

class Glasshouse {
  readonly tracer: Tracer;
  constructor(options?: GlasshouseOptions);
  startSpan(name: string, options?: StartSpanOptions): LiveSpan;
  observe<T>(name: string, fn: (span: LiveSpan) => T | Promise<T>, options?: StartSpanOptions): Promise<T>;
  get spans(): readonly Span[];
  trace(traceId: string): Trace;
  graph(traceId?: string): AgentGraph;
  mermaid(traceId?: string): string;
  loops(traceId?: string, options?: LoopOptions): LoopFinding[];
  attribute(traceId?: string): FailureAttribution;
  totals(traceId?: string): Required<TokenUsage>;
  auditTrail(): readonly AuditEntry[];
  verifyAudit(): Promise<ChainVerification>;
  snapshot(traceId?: string): TraceSnapshot;
  sealedSnapshot(traceId: string | undefined, privateKey: Jwk, publicKey: Jwk): Promise<SignedSnapshot<TraceSnapshot>>;
  toOtlp(traceId?: string, options?: OtlpExportOptions): OtlpExport;
  alert(alert: Alert): Promise<AlertDeliveryResult[]>;
  reset(): void;                          // drops collected spans; the audit chain is preserved
}

function createGlasshouse(options?: GlasshouseOptions): Glasshouse;
```

A method given no `traceId` operates over every collected span; given a `traceId` it operates over that trace alone.

#### `class Tracer` and `class LiveSpan`

The tracer collects finished spans and fans them out to exporters. A `LiveSpan` is the mutable handle you hold while work runs; `end()` seals it into an immutable, hashed `Span`.

```ts
class Tracer {
  constructor(options?: TracerOptions);                                   // clock, random, exporters
  startSpan(name: string, options?: StartSpanOptions): LiveSpan;          // handle must be end()ed
  observe<T>(name: string, fn: (span: LiveSpan) => T | Promise<T>, options?: StartSpanOptions): Promise<T>;
  get spans(): readonly Span[];                                           // finished spans, in end order
  trace(traceId: string): Trace;
  traces(): Trace[];
  addExporter(exporter: SpanExporter): this;
  flush(exporter?: SpanExporter): Promise<void>;                          // re-export collected spans
  reset(): void;
}

interface SpanExporter { export(spans: readonly Span[]): void | Promise<void>; }

class LiveSpan {
  readonly traceId: TraceId;
  readonly spanId: string;
  readonly parentSpanId: string | undefined;
  readonly name: string;
  readonly kind: SpanKind;
  setAttribute(key: string, value: AttributeValue): this;
  setAttributes(attributes: Attributes): this;
  addEvent(name: string, attributes?: Attributes, timestamp?: number): this;
  setStatus(code: SpanStatusCode, message?: string): this;
  setUsage(usage: TokenUsage): this;
  setAgent(agentId: string): this;
  setModel(model: string, provider?: string): this;
  recordError(error: unknown): this;        // marks error, attaches an exception event
  startChild(name: string, options?: StartSpanOptions): LiveSpan;
  get ended(): boolean;
  end(endTime?: number): Promise<Span>;     // idempotent; first call seals and registers
}
```

`observe` is the everyday way to make a swarm transparent: it starts the span, passes the live handle to `fn`, marks the span `ok` on success or captures the error and marks it `error` on throw, ends it either way, and returns whatever `fn` returned.

#### `function createSpan`

```ts
function createSpan(input: SpanInput, random?: RandomSource): Promise<Span>;
```

Validates the invariants every downstream module relies on, generates a span id if absent, computes `durationMs` as `endTime - startTime`, normalizes attributes and events, and seals the span with a content hash. An empty name, a non-finite time, an `endTime` before `startTime`, an unknown kind, a non-scalar attribute, or a negative or non-finite token usage are each rejected.

### 2.3 The data model

```ts
type TraceId = string & { readonly __brand: "TraceId" };   // 32 lowercase hex chars (128-bit)
type SpanId  = string & { readonly __brand: "SpanId" };    // 16 lowercase hex chars (64-bit)
type AgentId = string & { readonly __brand: "AgentId" };   // a logical agent identity, non-empty
type Clock = () => number;                                  // epoch milliseconds
type RandomSource = (length: number) => Uint8Array;         // bytes; defaults to Web Crypto

type SpanKind =
  | "agent" | "reasoning" | "llm" | "tool" | "memory"
  | "state" | "decision" | "verification" | "handoff" | "custom";

type SpanStatusCode = "unset" | "ok" | "error";
interface SpanStatus { readonly code: SpanStatusCode; readonly message?: string; }

type AttributeScalar = string | number | boolean;
type AttributeValue = AttributeScalar | readonly AttributeScalar[];
type Attributes = Readonly<Record<string, AttributeValue>>;

interface SpanEvent { readonly name: string; readonly timestamp: number; readonly attributes: Attributes; }

interface TokenUsage {
  readonly inputTokens?: number; readonly outputTokens?: number;
  readonly totalTokens?: number; readonly costUsd?: number;
}

type Severity = "info" | "low" | "medium" | "high" | "critical";

interface Span {
  readonly traceId: TraceId; readonly spanId: SpanId; readonly parentSpanId?: SpanId;
  readonly name: string; readonly kind: SpanKind; readonly agentId?: AgentId;
  readonly model?: string; readonly provider?: string;
  readonly startTime: number; readonly endTime: number; readonly durationMs: number;
  readonly status: SpanStatus; readonly attributes: Attributes; readonly events: readonly SpanEvent[];
  readonly usage?: TokenUsage; readonly hash: string;     // SHA-256 of canonical content
}

interface Trace { readonly traceId: TraceId; readonly spans: readonly Span[]; }
```

`SpanInput` is the construction shape: it omits `durationMs` and `hash` (both are computed), accepts an optional `spanId` (generated if absent), and takes `agentId` as a free-form string that `createSpan` brands.

The ten **span kinds** mirror a multi-agent turn: an `agent` span contains `reasoning`, `llm`, `tool`, `memory`, `state`, `decision`, `verification`, and `handoff` children, with `custom` for anything else. The kind defaults to `custom` when absent or unrecognized. `SPAN_KINDS`, `SEVERITIES`, and `SEVERITY_RANK` (`info` 0, `low` 1, `medium` 2, `high` 3, `critical` 4) are exported constants.

### 2.4 The content hash and canonicalization

A span's `hash` is the SHA-256 hex digest of its canonical content: every field except the hash itself, serialized by `canonicalStringify`. Canonical JSON emits object keys in lexicographic order at every depth, rejects non-finite numbers, BigInt, functions, symbols, and `undefined`, and maps an absent optional field to `null` in the hashed content (`parentSpanId`, `agentId`, `model`, `provider`, and `usage` each fold to `null` when unset). Because the encoding is deterministic across runtimes and runs, the same logical span always hashes to the same value, so any later edit to a sealed span is detectable. `hashSpan` recomputes the digest and `verifySpanHash` compares it against a span's stored `hash`.

Attributes are normalized before hashing: keys are sorted, each value must be a finite scalar or an array of finite scalars, and events are sorted by timestamp then name. This is what makes a span both portable and tamper-evident.

### 2.5 Error model

A single error type carries a stable, machine-readable code. Callers branch on `error.code`, never on message text. `isGlasshouseError` narrows an `unknown` without `instanceof` ceremony.

```
Error
 └─ GlasshouseError  { code: GlasshouseErrorCode, details?: Readonly<Record<string, unknown>> }
```

| Code | Raised when |
|---|---|
| `invalid_input` | A malformed value: an empty span name, a non-finite time, an `endTime` before `startTime`, an unknown kind, a non-scalar attribute, a negative token usage, a bad hex string, a bad JWK |
| `invalid_span` | A corrupt span tree, for example a parent chain that contains a cycle |
| `invalid_trace_id` | A trace id that is not 32 lowercase hex characters |
| `invalid_span_id` | A span id that is not 16 lowercase hex characters |
| `not_found` | A referenced entity is absent |
| `verification_failed` | A hash or chain integrity check did not hold |
| `signature_invalid` | A snapshot signature did not verify |
| `unsupported` | Web Crypto (`globalThis.crypto.subtle`) is not available in the runtime |
| `io_error` | A file operation failed |

### 2.6 Audit events

The audit chain links spans append-only. Each `AuditEntry` has `index`, `spanId`, `traceId`, `spanHash` (the span's own content hash), `timestamp`, `previousHash`, and `hash`. `AuditChain.append(span)` computes the linking hash over the canonicalized entry content and the previous entry's hash, then pushes it; appends are serialized internally so concurrent appends keep the chain valid rather than racing on the head. `entries` returns the entries in order, `head` is the latest hash, and `length` the count. `verifyChain(entries)` recomputes the chain and returns `{ valid, brokenAt?, reason? }`: the index and cause of the first broken entry when invalid, whether the break is an index out of sequence, a `previousHash` that does not link, or a hash mismatch. `GENESIS_HASH` is the 64-zero hash preceding the first entry. The seal is an integrity seal, not a digital signature: it proves a log was not altered after sealing, not who produced it. The log is tamper-evident, meaning alteration is detectable, not unalterable.

---

## 3. Architecture

```
+-------------------------------------------------+
| Caller code                                     |
| const g = createGlasshouse({ exporters })       |
| await g.observe("agent.turn", (s) => work(s))   |
+-----------------------+-------------------------+
                        | running work
                        v
+-------------------------------------------------+
| Glasshouse facade                               |
| - Tracer.observe wraps work into a LiveSpan     |
| - end() seals it into an immutable, hashed Span |
| - exporters receive each finished span (tracer) |
| - optional AuditChain links spans (audit)       |
+-----------------------+-------------------------+
                        | finished, hashed spans
                        v
+-------------------------------------------------+
| Analysis over the spans                         |
|   buildAgentGraph -> nodes + handoff edges      |
|   detectLoops     -> repeat + ping-pong         |
|   attributeFailure-> root-cause span + agent    |
|   drift detectors -> z-score, EWMA, PH, PSI     |
|   toOtlpExport    -> OTLP/JSON for any collector |
|   AlertDispatcher -> 13 channels by severity    |
|   redactSpan / signSnapshot before export       |
+-----------------------+-------------------------+
                        | graph + verdicts + envelopes
                        v
                  Dashboards, collectors, audits
```

### 3.1 The tracer and the span

`./tracer` turns running work into finished spans. A `LiveSpan` shares its parent's trace id and points back to its parent's span id; builder methods chain. `end()` is idempotent: the first call seals the span through `createSpan` and registers it with the tracer, which appends it to the finished list and fans it to every exporter; later calls return the same sealed span. `./span` owns construction, validation, the parent/child tree (`buildSpanTree`, which rejects a cyclic parent chain as a corrupt trace), and the usage rollup (`totalUsage`). A dangling parent is treated as a root, so no span is ever orphaned.

### 3.2 OpenTelemetry interoperability

`./otel` maps a Glasshouse span to and from an OTLP/JSON span. `genAiAttributes` derives the GenAI semantic-convention keys from the span's provider, model, agent, and usage: `gen_ai.system`, `gen_ai.request.model`, `gen_ai.agent.id`, and the `gen_ai.usage.*` token and cost keys. `toOtlpSpan` writes OTel `SpanKind` numbers (`agent` to server `2`, `llm` and `tool` to client `3`, everything else to internal `1`), `unixNano` times (epoch ms times `1_000_000`, rounded), and OTel status codes (`ok` 1, `error` 2, `unset` 0). The rich span kind round-trips through the `glasshouse.span.kind` attribute: `fromOtlpSpan` reads it back, lifts the `gen_ai.*` keys into first-class fields without duplicating them as attributes, and recomputes the hash, rejecting a trace id that is not 32 lowercase hex characters. `toOtlpExport` wraps spans in a complete envelope with `service.name` (default `glasshouse`) and a scope of `@takk/glasshouse` at the package version. This is what lets a trace flow into any OTLP collector and lets spans those tools emit flow back into the Glasshouse model.

### 3.3 The agent graph

`./graph` is the glass in Glasshouse. `buildAgentGraph` collapses the spans of a trace into the swarm's agents: each `AgentNode` aggregates its span count, a per-kind tally, input, output, and total tokens, cost, error count, total duration, and the set of models it used. The agent a span belongs to is resolved by walking up the parent chain to the nearest ancestor that declares an `agentId`, falling back to `(unattributed)` (`UNATTRIBUTED`). An `AgentEdge` is drawn whenever a span's parent resolves to a different agent than the span itself, which is the rule that captures a call, a delegation, or a handoff; the edge carries a count and the set of span kinds that crossed it. Nodes and edges are sorted deterministically. `findCycles` runs a depth-first search and returns each directed cycle as an ordered list of node ids, treating a self-loop as a cycle on its own; `hasCycle` is the boolean. `toMermaid` and `toDot` render the graph for any Mermaid or Graphviz viewer. This is the open answer to opaque routing: the whole composition is a value you can log, render, diff, and review.

### 3.4 Drift detection

`./drift` ships streaming, O(1)-per-observation detectors that keep running sufficient statistics, never the full history, so they run cheaply on a live feed. `RunningStats` is Welford's online mean and variance, exposing population and sample variance, standard deviation, and a `zScore`. `ZScoreDriftDetector` flags an observation as drift when its absolute z-score against the running baseline meets a threshold (default 3) after a warmup of observations (default 20), so a tiny, noisy baseline does not raise false positives; its `DriftVerdict` carries the statistic, threshold, value, baseline mean, and a severity escalated from the z-score. `EwmaDetector` is an exponentially weighted moving average (default alpha 0.3) with a deviation alarm. `PageHinkleyDetector` is the classic sequential change-point test for the mean of a stream, alarming when the cumulative deviation strays past `lambda` (default 50, delta 0.005). `populationStabilityIndex` measures distribution shift between an expected and an actual histogram over the same buckets, with a small epsilon floor so the logarithm stays finite; `psiSeverity` classifies it by the standard thresholds, `medium` at 0.1 and `high` at 0.25.

### 3.5 Failure attribution

`./attribution` answers who failed and when. `attributeFailure` finds the error spans, sorts them by start time, and scores each one: a leaf error with no failing descendant is the likely origin and earns 0.6, an error that merely cascaded up from a failing child earns 0.1, and the earliest failure in the trace adds 0.4, capped at 1. The blames are ranked, the top one names the `rootCause` span (with its agent, kind, start time, and status message) and the `culpritAgent`, and `propagation` lists the error span ids in time order. The result distinguishes a leaf-origin failure from the downstream errors that inherited it.

### 3.6 Loop detection

`./loops` finds runtime loops, the wasted work distinct from the structural parent cycles the span module rejects. Spans are ordered by start time only, with insertion order preserved on a timestamp tie, which is the true execution order, since a span-id tiebreak would scatter same-millisecond spans and hide a genuine consecutive-repeat loop. `detectLoops` reports a `repeat` finding when the same per-span signature (agent, kind, name by default, overridable) recurs consecutively at least `repeatThreshold` times (default 3), and a `pingpong` finding when two agents bounce a task back and forth for at least `pingPongThreshold` exchanges (default 2). Each `LoopFinding` carries the kind, signature, the agents and span ids involved, the occurrence count, and a severity scaled by the count.

### 3.7 Alerting

`./alerts` fans an alert out when drift, a loop, or a failure crosses a severity threshold. The thirteen channel kinds are `console`, `memory`, `callback`, `webhook`, `slack`, `discord`, `telegram`, `teams`, `pagerduty`, `opsgenie`, `datadog`, `sentry`, and `email` (`ALERT_CHANNEL_KINDS`). The console, memory, and callback channels are local; the rest speak their provider's webhook or API shape over the global `fetch`, which is injectable so the channels are fully testable offline. `AlertDispatcher` holds a list of channels and a `minSeverity`: `dispatch` compares the alert's severity against the threshold using `SEVERITY_RANK`, skips every channel below it (returning a skipped result per channel), and otherwise delivers to each in turn, returning one `AlertDeliveryResult` per channel. It never throws on a channel failure, so the caller always sees which sinks delivered. A file alert channel would need `node:fs`, so it lives in the `node` entry point instead.

### 3.8 Sampling

`./sampling` keeps trace volume affordable without losing the traces that matter. `RatioSampler` decides per trace deterministically by mapping the leading bytes of the trace id to a fraction in `[0, 1)` and keeping it below the ratio, so a sampled trace is never half-recorded. `RateLimitSampler` is a token bucket over span start times that keeps up to `perSecond` spans in any one-second window and drops the rest, a hard ceiling in front of a more nuanced sampler. `AlwaysSampler` and `NeverSampler` are the constant decisions. `tailSample` looks at a set of finished spans, groups them by trace, and keeps a whole trace if any span errored (`keepOnError`, default true), if any span ran at least `keepSlowerThanMs`, or if the trace falls inside a baseline ratio, which is the policy you actually want in production: cheap on the happy path, complete on the failures. `bernoulli` is a deterministic, seedable single-probability decision.

### 3.9 Redaction

`./redaction` strips sensitive values out of spans before they leave your infrastructure. A `RedactionPolicy` is a list of rules that match an attribute key or a scalar value by regular expression and apply one of three actions: `redact` replaces the value with `[redacted]`, `hash` replaces it with a deterministic `sha256:` prefix of the digest so a masked value stays joinable across spans without revealing the plaintext, and `partial` keeps a few characters on each side. `defaultRedactionPolicy` redacts common credential-bearing keys (api key, authorization, password, secret, token, bearer) and hashes identity keys (email, user id, phone, ssn). `redactSpan` returns a fresh, re-hashed span so the masked span is still tamper-evident; `redactSpans` applies one policy to a set.

### 3.10 Audit chain and signing

`./audit` links spans into a tamper-evident chain: each entry hashes the span's content hash together with the previous entry's hash, so any later edit, reorder, or deletion breaks the linkage and `verifyChain` reports exactly where and why. `./signing` seals a trace snapshot with an Ed25519 signature over Web Crypto: `generateSigningKeyPair` mints a key pair exported as JWKs, `signSnapshot` canonical-stringifies the snapshot and signs the bytes, and `verifyWithKey` and `verifySnapshotSignature` check the signature against a supplied or embedded public JWK. An exported trace can be proven to come from the holder of the private key and to be unaltered in transit between stores. There is no `node:crypto`; the `Jwk` type is imported type-only and erased at build, keeping the surface runnable on the edge and in the browser.

### 3.11 MCP surface

`./mcp` exposes the swarm's observability as a Model Context Protocol surface, all as plain objects that register on any MCP server without an SDK dependency. `createTraceTools` returns three tools over a `TraceSource` (anything with a `spans` property, which a `Tracer` satisfies): `glasshouse_trace` returns the spans of a trace as JSON, `glasshouse_graph` returns the agent graph as Mermaid plus structured JSON, and `glasshouse_query` filters spans by trace id, agent id, kind, status, or a case-insensitive name substring. `createTraceResource` exposes the current spans as a readable JSON resource at `glasshouse://traces`. An agent debugging another agent can ask "show me the graph" or "which spans failed" through the same protocol it already speaks.

### 3.12 Runtime entry points

The node-free core re-exports from the root and runs wherever Web Crypto does. Two entry points are runtime-specific. `./node` is the only surface that touches the Node file system: `fileSpanExporter` appends finished spans to a single JSON array file, reading fresh and writing atomically through a temp file and rename so the file is a complete, valid JSON document at every moment and concurrent exports in one process never corrupt it; `readTraceFile` reads it back; `fileAlertChannel` appends alerts as JSON lines. `./edge` pushes spans off the box over `fetch` with no Node dependency, so it runs on Cloudflare Workers, Vercel Edge, Deno, Bun, and the browser: `otlpHttpExporter` speaks OTLP/HTTP JSON to a collector's `/v1/traces`, and `fetchSpanExporter` posts the raw Glasshouse spans to any endpoint you control. Both report a delivery failure through an `onError` callback rather than throwing, so a tracing fault never breaks the traced path.

---

## 4. Operational SLOs

The library is small; targets here are runtime characteristics, not service SLOs.

| Target | Budget |
|---|---|
| Runtime dependencies (required) | 0 |
| Drift detectors | O(1) per observation, no full history retained |
| Span sealing | one SHA-256 digest over canonical content via Web Crypto |
| Audit appends | serialized internally, never racing on the head |
| Cryptography | Web Crypto only, no `node:crypto` in the core |
| Outbound network | none from the core; only configured exporters and alert channels reach out |
| Engines | Node >= 20 (Bun, Deno, Workers, Vercel Edge, and the browser also supported) |

Bundle budgets are enforced by `size-limit` in CI, and type correctness across `import`/`require` by `attw` and `publint`.

---

## 5. Stability promise

### 5.1 What counts as the public API

For 1.0.0 onward:

- Every name exported from the root and from each subpath export.
- Every type, interface, class shape, function signature, and discriminated-union variant reachable from those exports.
- The shape of `Span`, `SpanInput`, `Trace`, `TokenUsage`, `SpanStatus`, `SpanEvent`, the `SpanKind` and `Severity` enumerations, `GlasshouseOptions`, `TraceSnapshot`, every drift, attribution, loop, alert, sampling, and redaction type, every audit type, and every OTLP/JSON type.
- The `SpanExporter.export`, `AlertChannel.send`, and `Sampler.decide` contracts.
- The content-hash and canonicalization rules, the audit chain linking rule, and the OTLP/GenAI mapping.
- The CLI commands of `glasshouse` and its exit codes.
- The JSON schema of a trace file, an OTLP export envelope, an audit chain, and a signed snapshot.

Not part of the public API:

- Anything inside `src/` that is not re-exported from a public entry point.
- The internal heuristic constants of the drift detectors, the attribution scores, and the loop severities.
- The format of any debug output.

### 5.2 SemVer policy

| Change | Bump |
|---|---|
| Bug fix, internal refactor, doc-only | patch (`1.0.0 -> 1.0.1`) |
| New export, new optional field, new entry point, a new alert channel, a new sampler or detector | minor (`1.0.0 -> 1.1.0`) |
| Renaming/removing an export, signature change, hash or canonicalization change, snapshot or trace-file schema change, CLI command removal | major (`1.0.0 -> 2.0.0`) |

A change to the content-hash or canonicalization rules is breaking because it invalidates every previously sealed span and audit chain.

### 5.3 Deprecation policy

Breaking a public API requires:

1. **Announce** the deprecation in a minor release of the current major: add `@deprecated` JSDoc on the export.
2. **Ship** the deprecated API for at least one further minor of the same major. Consumers must always have a non-deprecated path.
3. **Remove** only in the next major release, accompanied by a `MIGRATING.md` with a migration recipe.

Security-driven exceptions ship in the next patch across all supported majors with a `### Security` CHANGELOG entry.

### 5.4 License and provenance invariants

- License stays Apache-2.0 within a major.
- `NOTICE` is preserved verbatim in the tarball.
- Every release is published with `--provenance` (SLSA attestation by GitHub Actions). Consumers can verify via `npm view @takk/glasshouse@<version> --json | jq .dist.attestations`.

---

## 6. CLI

The `glasshouse` binary reads a trace file (a JSON array of spans, as written by the file exporter) and renders the agent graph, detects loops, attributes failure, verifies span hashes, converts to OTLP, prints totals, or mints a signing key pair. It carries no credentials and reaches no network.

### 6.1 `graph <file>`

Builds the agent graph from a trace file. Renders Mermaid by default, or Graphviz DOT with `--dot`, or structured JSON with `--json`. Prints a warning to stderr when the graph contains cycles.

### 6.2 `loops <file>`

Detects runtime loops (repeats and ping-pong) and prints the findings as JSON.

### 6.3 `attribute <file>`

Attributes a failed trace to a root-cause span and agent, printed as JSON.

### 6.4 `verify <file>`

Recomputes and checks every span content hash, reporting each mismatch and a tampered-count summary.

### 6.5 `otel <file>`

Converts the trace file to an OTLP/JSON export envelope.

### 6.6 `stats <file>`

Prints span counts, trace and error counts, and token and cost totals as JSON.

### 6.7 `keygen`

Generates an Ed25519 signing key pair (JWK), printed as JSON.

### 6.8 Flags

| Flag | Meaning |
|---|---|
| `--mermaid` | `graph`: render Mermaid (the default) |
| `--dot` | `graph`: render Graphviz DOT |
| `--json` | `graph`: render structured JSON |
| `-h`, `--help` | Show help |
| `-v`, `--version` | Print the version |

### 6.9 Exit codes

| Code | Meaning |
|---|---|
| `0` | Success |
| `2` | Usage error (a missing or unknown command, or a missing file path) |
| `10` | Trace file not found |
| `20` | Invalid input (the file is not valid JSON, or not a JSON array of spans) |
| `21` | Verification failed (one or more span hashes did not match) |

---

## 7. Runtime expectations

- Glasshouse is a library; it does not call out to any service at import time and makes no outbound network calls of its own. The only outbound calls are the ones a configured exporter or alert channel makes to an endpoint you choose.
- The core is node-free: the single cryptographic dependency is Web Crypto on `globalThis.crypto`, which Node 20+, Bun, Deno, Workers, Vercel Edge, and modern browsers all provide. A runtime without it raises an `unsupported` error.
- Span construction, the agent graph, drift, attribution, and loops are deterministic for given inputs. Sealing a span, appending to the audit chain, and signing a snapshot are asynchronous because they await a Web Crypto digest.
- Span hashing and audit chaining make tampering detectable, not impossible: the chain is tamper-evident, not unalterable storage, and the integrity seal is not a digital signature. Provenance comes from the separate Ed25519 signing surface.
- Injecting a deterministic `clock` and `random` source makes a whole trace, its hashes, and its audit chain reproducible across runs.

---

## 8. Test surface

- Unit tests for every module: canonical JSON, the id generation and validation, the span model (construction, validation, the tree, cycle rejection, the usage rollup, hash verification), the tracer and `observe`, the OTLP round-trip and the GenAI mapping, the agent graph (aggregation, the handoff-edge rule, cycle detection, and the renderers), every drift detector and the PSI thresholds, failure attribution (leaf-origin versus cascade), loop detection (repeat and ping-pong with the insertion-order tiebreak), the alert dispatcher and every channel over an injected fetch, the samplers and tail sampling, redaction with the default policy, the audit chain (known digest, tamper and broken-link detection), Ed25519 signing and verification, the MCP tools and resource, and the CLI commands with their exit codes.
- A distribution smoke test that exercises the compiled ESM and CJS artifacts, a real trace, the audit chain, and spawns the compiled CLI as a single Node process.
- Runnable examples that import the compiled `dist` and produce every number from real execution.

Coverage thresholds are enforced via `vitest.config.ts`.

---

## 9. Non-goals (in 1.0)

- A bundled vector database or trace store (the spans are plain values; persistence is the `node` file exporter or an exporter to a store you run).
- A hosted service or dashboard (Glasshouse is a library; a trace flows to your own collector or to any OTLP-compatible backend over the edge exporters).
- An outbound call from the core (the core never reaches the network; only a configured exporter or alert channel does, to an endpoint you choose).
- Streaming span ingestion as a protocol (the 1.0 line is a set of values and exporters, not a wire server).
- A digital-signature audit chain (the chain seal is integrity-only; provenance is the separate Ed25519 signing surface).
- Provider SDKs or a model transport (Glasshouse traces work an injected client does; an orchestrator such as the optional peer `@takk/coryphaeus` and a transport such as the optional peer `@takk/caduceus` are separate packages).

---

**Owner:** David C Cavalcante, davcavalcante@proton.me, Takk Innovate Studio, https://takk.ag
**Repository:** github.com/davccavalcante/glasshouse
