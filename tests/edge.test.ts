import { describe, expect, it } from "vitest";
import { type FetchLike, fetchSpanExporter, otlpHttpExporter } from "../src/edge/index.js";
import { makeSpan } from "./helpers.js";

describe("edge exporters", () => {
  it("otlpHttpExporter posts an OTLP envelope", async () => {
    let captured: { url: string; body: string } | undefined;
    const fetchImpl: FetchLike = async (url, init) => {
      captured = { url, body: init.body };
      return { ok: true, status: 200 };
    };
    const exporter = otlpHttpExporter("https://collector/v1/traces", {
      fetchImpl,
      serviceName: "swarm",
    });
    await exporter.export([await makeSpan({ name: "x" })]);
    expect(captured?.url).toBe("https://collector/v1/traces");
    const body = JSON.parse(captured?.body ?? "{}");
    expect(body.resourceSpans[0].scopeSpans[0].spans).toHaveLength(1);
  });

  it("skips empty batches", async () => {
    let called = false;
    const fetchImpl: FetchLike = async () => {
      called = true;
      return { ok: true, status: 200 };
    };
    await otlpHttpExporter("https://x", { fetchImpl }).export([]);
    expect(called).toBe(false);
  });

  it("fetchSpanExporter posts raw spans", async () => {
    let body = "";
    const fetchImpl: FetchLike = async (_url, init) => {
      body = init.body;
      return { ok: true, status: 200 };
    };
    await fetchSpanExporter("https://x", { fetchImpl }).export([await makeSpan({ name: "y" })]);
    expect(JSON.parse(body).spans).toHaveLength(1);
  });

  it("routes failures to onError instead of throwing", async () => {
    let error: unknown;
    const fetchImpl: FetchLike = async () => {
      throw new Error("down");
    };
    const exporter = otlpHttpExporter("https://x", {
      fetchImpl,
      onError: (e) => {
        error = e;
      },
    });
    await expect(exporter.export([await makeSpan({ name: "z" })])).resolves.toBeUndefined();
    expect((error as Error).message).toBe("down");
  });
});
