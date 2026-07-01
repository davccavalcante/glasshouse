import { describe, expect, it, vi } from "vitest";
import type { Alert } from "../src/alerts/index.js";
import {
  ALERT_CHANNEL_KINDS,
  AlertDispatcher,
  callbackChannel,
  consoleChannel,
  type FetchLike,
  memoryChannel,
  slackChannel,
  webhookChannel,
} from "../src/alerts/index.js";

const sample: Alert = { title: "Drift", message: "latency up", severity: "high", source: "swarm" };

describe("alert channels", () => {
  it("exposes thirteen channel kinds", () => {
    expect(ALERT_CHANNEL_KINDS).toHaveLength(13);
  });

  it("memory channel collects alerts", async () => {
    const channel = memoryChannel();
    const result = await channel.send(sample);
    expect(result.ok).toBe(true);
    expect(channel.alerts).toHaveLength(1);
    channel.reset();
    expect(channel.alerts).toHaveLength(0);
  });

  it("callback channel invokes and captures errors", async () => {
    const seen: Alert[] = [];
    const ok = await callbackChannel((a) => {
      seen.push(a);
    }).send(sample);
    expect(ok.ok).toBe(true);
    expect(seen).toHaveLength(1);

    const bad = await callbackChannel(() => {
      throw new Error("nope");
    }).send(sample);
    expect(bad.ok).toBe(false);
    expect(bad.error).toBe("nope");
  });

  it("console channel writes a formatted line", async () => {
    const sink = vi.fn();
    await consoleChannel(sink).send(sample);
    expect(sink).toHaveBeenCalledWith(expect.stringContaining("[HIGH]"));
    expect(sink).toHaveBeenCalledWith(expect.stringContaining("Drift"));
  });

  it("webhook and slack channels POST through the injected fetch", async () => {
    const calls: Array<{ url: string; body: string }> = [];
    const fetchImpl: FetchLike = async (url, init) => {
      calls.push({ url, body: init.body });
      return { ok: true, status: 200 };
    };
    const webhook = await webhookChannel("https://example/hook", fetchImpl).send(sample);
    expect(webhook).toEqual({ channel: "webhook", ok: true, status: 200 });

    await slackChannel("https://slack/hook", fetchImpl).send(sample);
    const slackBody = JSON.parse(calls[1]?.body ?? "{}");
    expect(slackBody.text).toContain("Drift");
  });

  it("reports a fetch failure without throwing", async () => {
    const fetchImpl: FetchLike = async () => {
      throw new Error("network down");
    };
    const result = await webhookChannel("https://x", fetchImpl).send(sample);
    expect(result.ok).toBe(false);
    expect(result.error).toBe("network down");
  });
});

describe("AlertDispatcher", () => {
  it("fans out to all channels", async () => {
    const a = memoryChannel();
    const b = memoryChannel();
    const dispatcher = new AlertDispatcher({ channels: [a] }).add(b);
    const results = await dispatcher.dispatch(sample);
    expect(results).toHaveLength(2);
    expect(a.alerts).toHaveLength(1);
    expect(b.alerts).toHaveLength(1);
    expect(dispatcher.channelNames).toEqual(["memory", "memory"]);
  });

  it("skips channels below the minimum severity", async () => {
    const channel = memoryChannel();
    const dispatcher = new AlertDispatcher({ channels: [channel], minSeverity: "high" });
    const results = await dispatcher.dispatch({ title: "x", message: "y", severity: "low" });
    expect(results[0]?.skipped).toBe(true);
    expect(channel.alerts).toHaveLength(0);
  });
});
