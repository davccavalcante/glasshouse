/**
 * The only surface that touches the Node file system. It persists spans to disk
 * so a trace survives a restart with no database, and it writes alerts to a log
 * file. Writes for a given path are serialized and committed atomically through a
 * temp file and rename, so concurrent exports in one process never corrupt the
 * file. A multi-process collector should push to a real store instead.
 */

import { promises as fs } from "node:fs";
import { dirname } from "node:path";
import type { AlertChannel, AlertDeliveryResult } from "../alerts/index.js";
import type { Alert, Span } from "../index.js";
import type { SpanExporter } from "../tracer/index.js";

const writeChains = new Map<string, Promise<unknown>>();

function serialize<T>(path: string, work: () => Promise<T>): Promise<T> {
  const previous = writeChains.get(path) ?? Promise.resolve();
  const next = previous.then(work, work);
  writeChains.set(
    path,
    next.then(
      () => undefined,
      () => undefined,
    ),
  );
  return next;
}

async function readJsonArray<T>(path: string): Promise<T[]> {
  try {
    const raw = await fs.readFile(path, "utf8");
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return [];
    }
    throw error;
  }
}

async function writeAtomic(path: string, contents: string): Promise<void> {
  await fs.mkdir(dirname(path), { recursive: true });
  const temp = `${path}.${Math.floor(performance.now())}.tmp`;
  await fs.writeFile(temp, contents, "utf8");
  await fs.rename(temp, path);
}

/**
 * A span exporter that appends finished spans to a single JSON array file. Each
 * export reads the file fresh, appends, and writes atomically, so the file is a
 * complete, valid JSON document at every moment.
 */
export function fileSpanExporter(path: string): SpanExporter {
  return {
    export(spans) {
      if (spans.length === 0) {
        return;
      }
      return serialize(path, async () => {
        const existing = await readJsonArray<Span>(path);
        existing.push(...spans);
        await writeAtomic(path, JSON.stringify(existing, null, 2));
      });
    },
  };
}

/** Read spans previously written by `fileSpanExporter`. */
export function readTraceFile(path: string): Promise<Span[]> {
  return readJsonArray<Span>(path);
}

/** An alert channel that appends alerts to a JSON-lines log file. */
export function fileAlertChannel(path: string): AlertChannel {
  return {
    name: "file",
    send(alert: Alert): Promise<AlertDeliveryResult> {
      return serialize(path, async () => {
        await fs.mkdir(dirname(path), { recursive: true });
        await fs.appendFile(path, `${JSON.stringify(alert)}\n`, "utf8");
        return { channel: "file", ok: true } satisfies AlertDeliveryResult;
      });
    },
  };
}
