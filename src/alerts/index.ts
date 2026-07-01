/**
 * Alerting. When drift, a loop, or a failure crosses a severity threshold,
 * Glasshouse fans an alert out to one or more channels. Every channel here is
 * node-free: console and in-memory channels are local, and the network channels
 * speak their provider's webhook or API shape over the global `fetch`, which is
 * injectable so the channels are fully testable offline. A file channel would
 * need `node:fs`, so it lives in the `node` entry point instead.
 */

import type { AttributeScalar, Severity } from "../types.js";
import { SEVERITY_RANK } from "../types.js";

export interface Alert {
  readonly title: string;
  readonly message: string;
  readonly severity: Severity;
  readonly source?: string;
  readonly timestamp?: number;
  readonly attributes?: Readonly<Record<string, AttributeScalar>>;
}

export interface AlertDeliveryResult {
  readonly channel: string;
  readonly ok: boolean;
  readonly status?: number;
  readonly error?: string;
  readonly skipped?: boolean;
}

export interface AlertChannel {
  readonly name: string;
  send(alert: Alert): AlertDeliveryResult | Promise<AlertDeliveryResult>;
}

/** Minimal shape of a `fetch` response this module relies on. */
export interface FetchResponseLike {
  readonly ok: boolean;
  readonly status: number;
}

export type FetchLike = (
  url: string,
  init: { method: string; headers: Record<string, string>; body: string },
) => Promise<FetchResponseLike>;

/** The thirteen built-in channel kinds, for documentation and validation. */
export const ALERT_CHANNEL_KINDS = [
  "console",
  "memory",
  "callback",
  "webhook",
  "slack",
  "discord",
  "telegram",
  "teams",
  "pagerduty",
  "opsgenie",
  "datadog",
  "sentry",
  "email",
] as const;

export type AlertChannelKind = (typeof ALERT_CHANNEL_KINDS)[number];

function resolveFetch(injected?: FetchLike): FetchLike {
  if (injected) {
    return injected;
  }
  const globalFetch = (globalThis as { fetch?: unknown }).fetch;
  if (typeof globalFetch !== "function") {
    throw new Error("No global fetch available; pass a fetchImpl to the channel.");
  }
  return globalFetch as FetchLike;
}

async function deliver(
  name: string,
  url: string,
  payload: unknown,
  fetchImpl: FetchLike | undefined,
  headers: Record<string, string> = {},
): Promise<AlertDeliveryResult> {
  try {
    const response = await resolveFetch(fetchImpl)(url, {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify(payload),
    });
    return { channel: name, ok: response.ok, status: response.status };
  } catch (error) {
    return {
      channel: name,
      ok: false,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

function line(alert: Alert): string {
  const tag = `[${alert.severity.toUpperCase()}]`;
  const source = alert.source ? ` (${alert.source})` : "";
  return `${tag}${source} ${alert.title}: ${alert.message}`;
}

/** Logs alerts to a sink (defaults to `console.error`). */
export function consoleChannel(
  sink: (text: string) => void = (text) => console.error(text),
): AlertChannel {
  return {
    name: "console",
    send(alert) {
      sink(line(alert));
      return { channel: "console", ok: true };
    },
  };
}

/** Collects alerts in memory, for tests and local inspection. */
export class MemoryAlertChannel implements AlertChannel {
  readonly name = "memory";
  private readonly received: Alert[] = [];

  send(alert: Alert): AlertDeliveryResult {
    this.received.push(alert);
    return { channel: "memory", ok: true };
  }

  get alerts(): readonly Alert[] {
    return this.received;
  }

  reset(): void {
    this.received.length = 0;
  }
}

export function memoryChannel(): MemoryAlertChannel {
  return new MemoryAlertChannel();
}

/** Routes alerts to an arbitrary callback. */
export function callbackChannel(
  callback: (alert: Alert) => void | Promise<void>,
  name = "callback",
): AlertChannel {
  return {
    name,
    async send(alert) {
      try {
        await callback(alert);
        return { channel: name, ok: true };
      } catch (error) {
        return {
          channel: name,
          ok: false,
          error: error instanceof Error ? error.message : String(error),
        };
      }
    },
  };
}

/** Generic JSON webhook: POSTs the alert object verbatim. */
export function webhookChannel(
  url: string,
  fetchImpl?: FetchLike,
  headers?: Record<string, string>,
): AlertChannel {
  return {
    name: "webhook",
    send: (alert) => deliver("webhook", url, alert, fetchImpl, headers),
  };
}

/** Slack incoming webhook. */
export function slackChannel(url: string, fetchImpl?: FetchLike): AlertChannel {
  return {
    name: "slack",
    send: (alert) => deliver("slack", url, { text: line(alert) }, fetchImpl),
  };
}

/** Discord webhook. */
export function discordChannel(url: string, fetchImpl?: FetchLike): AlertChannel {
  return {
    name: "discord",
    send: (alert) => deliver("discord", url, { content: line(alert) }, fetchImpl),
  };
}

/** Telegram Bot API sendMessage. */
export function telegramChannel(
  botToken: string,
  chatId: string,
  fetchImpl?: FetchLike,
): AlertChannel {
  const url = `https://api.telegram.org/bot${botToken}/sendMessage`;
  return {
    name: "telegram",
    send: (alert) => deliver("telegram", url, { chat_id: chatId, text: line(alert) }, fetchImpl),
  };
}

/** Microsoft Teams incoming webhook (MessageCard). */
export function teamsChannel(url: string, fetchImpl?: FetchLike): AlertChannel {
  return {
    name: "teams",
    send: (alert) =>
      deliver(
        "teams",
        url,
        {
          "@type": "MessageCard",
          "@context": "https://schema.org/extensions",
          text: line(alert),
          title: alert.title,
        },
        fetchImpl,
      ),
  };
}

/** PagerDuty Events API v2. */
export function pagerDutyChannel(routingKey: string, fetchImpl?: FetchLike): AlertChannel {
  const url = "https://events.pagerduty.com/v2/enqueue";
  return {
    name: "pagerduty",
    send: (alert) =>
      deliver(
        "pagerduty",
        url,
        {
          routing_key: routingKey,
          event_action: "trigger",
          payload: {
            summary: `${alert.title}: ${alert.message}`,
            severity:
              alert.severity === "info"
                ? "info"
                : alert.severity === "low"
                  ? "warning"
                  : alert.severity,
            source: alert.source ?? "glasshouse",
          },
        },
        fetchImpl,
      ),
  };
}

/** Opsgenie alerts API. */
export function opsgenieChannel(apiKey: string, fetchImpl?: FetchLike): AlertChannel {
  const url = "https://api.opsgenie.com/v2/alerts";
  return {
    name: "opsgenie",
    send: (alert) =>
      deliver(
        "opsgenie",
        url,
        {
          message: alert.title,
          description: alert.message,
          priority: opsgeniePriority(alert.severity),
        },
        fetchImpl,
        { authorization: `GenieKey ${apiKey}` },
      ),
  };
}

function opsgeniePriority(severity: Severity): string {
  switch (severity) {
    case "critical":
      return "P1";
    case "high":
      return "P2";
    case "medium":
      return "P3";
    case "low":
      return "P4";
    default:
      return "P5";
  }
}

/** Datadog Events API. */
export function datadogChannel(
  apiKey: string,
  fetchImpl?: FetchLike,
  site = "datadoghq.com",
): AlertChannel {
  const url = `https://api.${site}/api/v1/events`;
  return {
    name: "datadog",
    send: (alert) =>
      deliver(
        "datadog",
        url,
        {
          title: alert.title,
          text: alert.message,
          alert_type:
            alert.severity === "info" ? "info" : alert.severity === "low" ? "warning" : "error",
          source_type_name: alert.source ?? "glasshouse",
        },
        fetchImpl,
        { "dd-api-key": apiKey },
      ),
  };
}

/** Sentry store endpoint via a project DSN-derived URL. */
export function sentryChannel(envelopeUrl: string, fetchImpl?: FetchLike): AlertChannel {
  return {
    name: "sentry",
    send: (alert) =>
      deliver(
        "sentry",
        envelopeUrl,
        { message: line(alert), level: alert.severity === "info" ? "info" : "error" },
        fetchImpl,
      ),
  };
}

/** Email via a JSON sending endpoint (for example a serverless mailer). */
export function emailChannel(
  endpoint: string,
  to: string,
  fetchImpl?: FetchLike,
  headers?: Record<string, string>,
): AlertChannel {
  return {
    name: "email",
    send: (alert) =>
      deliver(
        "email",
        endpoint,
        { to, subject: `[${alert.severity}] ${alert.title}`, body: alert.message },
        fetchImpl,
        headers,
      ),
  };
}

export interface AlertDispatcherOptions {
  readonly channels?: readonly AlertChannel[];
  readonly minSeverity?: Severity;
}

/**
 * Fans an alert out to every registered channel whose threshold it meets. The
 * dispatcher never throws on a channel failure; it returns one result per
 * channel so the caller can see exactly which sinks delivered.
 */
export class AlertDispatcher {
  private readonly channels: AlertChannel[];
  private readonly minRank: number;

  constructor(options: AlertDispatcherOptions = {}) {
    this.channels = [...(options.channels ?? [])];
    this.minRank = SEVERITY_RANK[options.minSeverity ?? "info"];
  }

  add(channel: AlertChannel): this {
    this.channels.push(channel);
    return this;
  }

  get channelNames(): readonly string[] {
    return this.channels.map((channel) => channel.name);
  }

  async dispatch(alert: Alert): Promise<AlertDeliveryResult[]> {
    if (SEVERITY_RANK[alert.severity] < this.minRank) {
      return this.channels.map((channel) => ({ channel: channel.name, ok: true, skipped: true }));
    }
    const results: AlertDeliveryResult[] = [];
    for (const channel of this.channels) {
      results.push(await channel.send(alert));
    }
    return results;
  }
}
