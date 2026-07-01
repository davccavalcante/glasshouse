# Privacy Notice, Glasshouse

This notice describes what data `@takk/glasshouse` processes when you install
and run it. Glasshouse is an npm library and CLI that runs entirely inside your
own process and infrastructure. The author (David C Cavalcante) hosts no
service, sees no traffic, and collects no telemetry.

Last updated: **2026-06-29**.

---

## 1. What Glasshouse is, and isn't

Glasshouse is an observability and transparent agent-graph library you install
and run in your own environment. There is **no Glasshouse cloud**, no account,
no sign-up. The author does not host any endpoint that your installation talks
to. The Glasshouse core makes **no outbound network calls**: it is tracing,
graph, and analysis logic over data you emit. The only data that ever leaves
your process is what **you** send through the optional edge exporters
(OTLP/fetch) and network alert channels, to the endpoints **you** explicitly
configure. Those flows are governed by your own infrastructure and the terms of
the endpoints you choose, not by Glasshouse.

---

## 2. Data Glasshouse processes (in your process)

### 2.1 Spans, the agent graph, and traces (in memory)

You start spans, set attributes, and record agent activity. Glasshouse holds in
process memory only the spans you emit (their names, timings, attributes,
status), the agent graph it builds from them, and the analysis it derives (drift
detection, failure attribution, loop detection). It holds no credentials of any
kind; nothing about your providers or models lives in Glasshouse.

### 2.2 What crosses the wire (only if you configure an exporter or alert)

Nothing crosses the wire by default. If you configure an edge exporter (OTLP or
fetch) or a network alert channel, the span data you choose to export is sent
from your infrastructure to the endpoints you configured, under your control.
Glasshouse neither proxies nor observes any other traffic; it only emits what
you tell it to, where you tell it to.

### 2.3 Redaction before export

Glasshouse provides redaction (`redact`, `hash`, `partial`) so you can mask
sensitive span attributes **before** any export. Use it to drop, hash, or
partially obscure values that should never leave your boundary. Redaction is
applied in process, ahead of any exporter or alert channel.

### 2.4 In-memory state (default)

By default the tracer's state lives only in process memory and is discarded on
exit. Sampling lets you keep only the fraction of traces you care about. State
stays where you put it; Glasshouse adds nothing persistent on its own.

### 2.5 File exporter (only if you use the node entry)

If you use the file exporter from `@takk/glasshouse/node`, Glasshouse writes
trace logs to the path you point it at, and the JSON loaders read only the files
you pass them. The files hold only the spans and traces you chose to persist.

**No secrets.** The records Glasshouse processes contain no API keys and no
provider credentials, because it never touches them. A saved trace log contains
the span attributes you recorded; mask sensitive values with redaction and treat
the file according to your own threat model, a typical project simply adds it to
`.gitignore`.

### 2.6 Audit log (only if you enable it)

If you seal traces into a SHA-256-chained, Ed25519-signed log, each entry is
appended to a tamper-evident, signed log. The payload carries only what you
seal. Do not place secrets in any value you log; use redaction first. The log
can be sealed and verified locally; it is never transmitted anywhere unless you
export it.

---

## 3. Data Glasshouse does NOT collect

- **No telemetry to the author.** Glasshouse makes zero outbound network calls to
  the author's infrastructure. Nothing leaves your process except the exports and
  alerts you configure to your own endpoints.
- **No credentials.** Glasshouse never touches provider keys or model
  credentials.
- **No analytics.** No usage statistics, no error reporting, no fingerprinting.
- **No third-party SDK that phones home.** Glasshouse has zero required runtime
  dependencies. Every `@takk` sibling is an optional peer you install explicitly.

---

## 4. GDPR, LGPD, and EU AI Act posture

Glasshouse runs on infrastructure you control, which is precisely the property
that lets it serve operators a closed, region-locked endpoint cannot. It holds
the spans you emit, the agent graph it builds, and the analysis it derives, all
**your** data under **your** control. Any personal data inside a span attribute
is governed by your own privacy program: Glasshouse neither persists nor
transmits it beyond the exports and alerts you explicitly configure, and
redaction lets you mask it before any export.

For operators in scope of **GDPR**, **LGPD**, or the **EU AI Act**:

- **Sovereignty**: the tracing and analysis run in your process, on your
  infrastructure; no third party sits in the middle of your traces.
- **Minimisation**: Glasshouse holds only the spans you emit, and no credentials;
  redaction and sampling let you keep less.
- **Right to erasure**: discard the in-memory state or delete the saved trace
  files to remove all retained state.
- **Portability**: a saved trace log is plain JSON, portable by construction.

If a span you record contains personal data, that flow is governed by your own
privacy program and the terms of any endpoint you export to, not by Glasshouse.

---

## 5. Security disclosure

See [`SECURITY.md`](./SECURITY.md) for vulnerability reports and the threat
model. The author can be reached at **davcavalcante@proton.me** (preferred) or
**say@takk.ag** (Takk relay) with the `[SECURITY]` prefix.

---

## 6. Children

Glasshouse is developer infrastructure with no user-facing surface and no
features directed at children. It is not intended for direct use by children
under 13.

---

## 7. Changes to this notice

This file is versioned in git alongside the code. Material changes are announced
in [`CHANGELOG.md`](./CHANGELOG.md) and in the next release notes on GitHub.

---

## 8. Contact

- General (author): **davcavalcante@proton.me**
- Takk relay: **say@takk.ag**
- LinkedIn: <https://linkedin.com/in/hellodav>
- Security: **davcavalcante@proton.me** (or **say@takk.ag**) with the
  `[SECURITY]` prefix (see [`SECURITY.md`](./SECURITY.md)).
