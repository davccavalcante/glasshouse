import { promises as fs } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { fileAlertChannel, fileSpanExporter, readTraceFile } from "../src/node/index.js";
import { makeSpan } from "./helpers.js";

let dir: string;

beforeEach(async () => {
  dir = join(tmpdir(), `glasshouse-test-${process.pid}-${Math.floor(performance.now())}`);
  await fs.mkdir(dir, { recursive: true });
});

afterEach(async () => {
  await fs.rm(dir, { recursive: true, force: true });
});

describe("file exporter", () => {
  it("writes spans and reads them back", async () => {
    const path = join(dir, "trace.json");
    const exporter = fileSpanExporter(path);
    await exporter.export([await makeSpan({ name: "a" })]);
    await exporter.export([await makeSpan({ name: "b" })]);
    const spans = await readTraceFile(path);
    expect(spans).toHaveLength(2);
    expect(spans.map((s) => s.name)).toEqual(["a", "b"]);
  });

  it("returns an empty array for a missing file", async () => {
    expect(await readTraceFile(join(dir, "missing.json"))).toEqual([]);
  });

  it("serializes concurrent exports without loss", async () => {
    const path = join(dir, "concurrent.json");
    const exporter = fileSpanExporter(path);
    const spans = await Promise.all(
      Array.from({ length: 6 }, (_, i) => makeSpan({ name: `s${i}` })),
    );
    await Promise.all(spans.map((span) => exporter.export([span])));
    expect(await readTraceFile(path)).toHaveLength(6);
  });

  it("appends alerts to a log file", async () => {
    const path = join(dir, "alerts.log");
    const channel = fileAlertChannel(path);
    await channel.send({ title: "t", message: "m", severity: "high" });
    await channel.send({ title: "u", message: "n", severity: "low" });
    const contents = await fs.readFile(path, "utf8");
    expect(contents.trim().split("\n")).toHaveLength(2);
  });
});
