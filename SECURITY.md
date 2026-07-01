# Security Policy

`@takk/glasshouse` is a stable (1.0.0) observability and transparent
agent-graph library for Massive Intelligence (IM) swarms. It produces
OpenTelemetry-compatible span traces, a live agent graph, and a
tamper-evident audit log over data you own. We take security reports
seriously and aim to acknowledge each one within two business days.

## Supported versions

Each published version follows strict SemVer (see [`SPEC.md`](./SPEC.md) and
[`.github/RELEASING.md`](./.github/RELEASING.md)). Only the latest minor of the
current major receives security patches; an older major receives critical-CVE
fixes for 6 months after the next major lands.

| Package | Supported |
|---|---|
| `@takk/glasshouse` | `1.0.x` (current `latest` dist-tag) |

## Reporting a vulnerability

**Please do not file public GitHub issues for security problems.** Send reports
to **davcavalcante@proton.me** (preferred) or **say@takk.ag** (Takk relay),
with the subject line beginning `[SECURITY]`.

Include, at minimum:

- Affected version (`npm ls @takk/glasshouse`).
- Reproduction steps or a minimal proof-of-concept.
- Impact assessment (what an attacker can achieve).
- Any suggested mitigation.

If your report involves a vulnerability in a third-party peer dependency, please
also link the upstream advisory (CVE, GHSA, etc.) so we can coordinate the
disclosure.

PGP / signed reports are welcome but not required. If you need an out-of-band
channel, ask in the first message and we will propose one.

## Response process

1. Acknowledgement within **2 business days**.
2. Triage and severity assignment within **7 days**.
3. Fix targeted for the next release; critical issues ship as an out-of-band
   patch on the affected minor.
4. Coordinated disclosure: the reporter is credited in the changelog and
   advisory unless they request anonymity.

## Threat model in scope

Findings in any of the following are in scope:

- **Audit-chain integrity.** Any way to make `verifyChain` return `valid: true`
  for a trace log that was altered after sealing, any SHA-256 hash-chain
  construction that lets a forged or reordered entry pass, or any way to defeat
  the chaining. The chain is an integrity seal: it proves a log was not altered
  after sealing.
- **Signature integrity.** Any way to make an Ed25519-signed trace log verify
  against a key that did not sign it, any way to strip or swap a signature
  without detection, or any flaw that lets a forged entry pass signature
  verification.
- **Redaction integrity.** Any way for a span attribute marked `redact`, `hash`,
  or `partial` to leak its original value into a span, the agent graph, an
  exporter payload, or a trace log, defeating the masking the user configured
  before export.
- **Exporter and alert-channel egress.** Any way to make the edge OTLP or fetch
  exporters or any of the 13 alert channels send trace data to an endpoint the
  user did not explicitly configure, or any path that turns the node-free core
  into an unintended outbound network caller.
- **Tracer and span input.** Any malformed span, attribute, or tool input that
  bypasses validation in the tracer, the span model, or the MCP tools and yields
  prototype pollution, an unbounded trace, or corrupted graph state.
- **File exporter and loaders.** Path traversal or any way to make the Node file
  exporter or the JSON loaders read or write outside the path you pass them, or
  any malicious saved trace or snapshot that bypasses validation and yields a
  malformed descriptor, prototype pollution, or corrupted state.
- **Supply chain.** Tarball contamination, compromised npm scope, or a published
  artifact whose provenance attestation does not match the source commit.

## Out of scope

- The security or correctness of the agents or models that Glasshouse observes.
  Glasshouse records spans you emit; it does not run, sandbox, or vouch for the
  workloads it traces.
- The content of span attributes you choose to record. Glasshouse offers
  redaction (`redact` / `hash` / `partial`) so you can mask sensitive values
  before export; deciding what to mask is your concern.
- The quality of the alert rules, sampling configuration, or graph you set up. A
  poor configuration produces poor signal; that is a usage concern, not a
  vulnerability.
- Exposure caused by a misconfiguration that points an exporter or alert channel
  at an endpoint you did not intend, or that disables redaction. Those choices
  are yours to make.
- Theoretical attacks against the cryptographic primitives used for the audit
  chain (SHA-256) and signing (Ed25519) and the Web Crypto implementation of the
  host runtime; report those upstream.

## Supply-chain assurances

- **Zero required runtime dependencies.** The attack surface from transitive
  dependencies is eliminated. Every `@takk` sibling is an optional peer
  dependency you install explicitly.
- **Node-free core.** The core never reaches the network on its own, and the
  audit chain and Ed25519 signing use the Web Crypto API
  (`globalThis.crypto.subtle`) rather than `node:crypto`. Only the optional
  `@takk/glasshouse/node` file exporter and loaders touch the Node standard
  library, and only the files you point them at; the edge exporters and alert
  channels reach only the endpoints you configure.
- **Tamper-evidence.** Every trace log can be SHA-256 hash-chained and Ed25519
  signed, so a sealed log is both unalterable after sealing and attributable to
  its signing key.
- **Provenance.** Every release is published with `npm publish --provenance`
  (SLSA attestation by GitHub Actions). Verify with
  `npm view @takk/glasshouse@<version> --json | jq .dist.attestations`.
- **Lockfile committed.** `pnpm-lock.yaml` is tracked in git for reproducible
  installs.
