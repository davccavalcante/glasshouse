import { describe, expect, it } from "vitest";
import { seededRandomSource } from "../src/ids.js";
import {
  AlwaysSampler,
  bernoulli,
  NeverSampler,
  RateLimitSampler,
  RatioSampler,
  tailSample,
} from "../src/sampling/index.js";
import { makeSpan, TRACE_A, TRACE_B } from "./helpers.js";

describe("samplers", () => {
  it("always and never samplers are absolute", async () => {
    const span = await makeSpan({ name: "x" });
    expect(new AlwaysSampler().decide(span).sampled).toBe(true);
    expect(new NeverSampler().decide(span).sampled).toBe(false);
  });

  it("ratio sampler is deterministic by trace id", async () => {
    const span = await makeSpan({ name: "x" });
    expect(new RatioSampler(1).decide(span).sampled).toBe(true);
    expect(new RatioSampler(0).decide(span).sampled).toBe(false);
    const sampler = new RatioSampler(0.5);
    expect(sampler.decide(span).sampled).toBe(sampler.decide(span).sampled);
  });

  it("rate limit sampler caps per one-second window", async () => {
    const sampler = new RateLimitSampler(2);
    const a = await makeSpan({ name: "a", startTime: 1000 });
    const b = await makeSpan({ name: "b", startTime: 1100 });
    const c = await makeSpan({ name: "c", startTime: 1200 });
    const d = await makeSpan({ name: "d", startTime: 2000 });
    expect(sampler.decide(a).sampled).toBe(true);
    expect(sampler.decide(b).sampled).toBe(true);
    expect(sampler.decide(c).sampled).toBe(false);
    expect(sampler.decide(d).sampled).toBe(true);
  });

  it("tail sampling keeps error traces and drops clean ones", async () => {
    const okA = await makeSpan({ name: "ok", traceId: TRACE_A });
    const errB = await makeSpan({
      name: "bad",
      traceId: TRACE_B,
      status: { code: "error" },
    });
    const kept = tailSample([okA, errB], { keepOnError: true, ratio: 0 });
    expect(kept.map((s) => s.traceId)).toEqual([TRACE_B]);
  });

  it("tail sampling keeps slow traces", async () => {
    const slow = await makeSpan({ name: "slow", startTime: 0, endTime: 5000 });
    const kept = tailSample([slow], { keepSlowerThanMs: 1000, ratio: 0 });
    expect(kept).toHaveLength(1);
  });

  it("bernoulli is deterministic with a seeded source", () => {
    expect(bernoulli(1, seededRandomSource(1))).toBe(true);
    expect(bernoulli(0, seededRandomSource(1))).toBe(false);
    expect(bernoulli(0.5, seededRandomSource(3))).toBe(bernoulli(0.5, seededRandomSource(3)));
  });
});
