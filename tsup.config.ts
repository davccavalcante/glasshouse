import { defineConfig } from "tsup";

/**
 * Dual ESM + CJS build with per-export entry points, so every subpath in the
 * package.json `exports` map resolves to a real file with matching types. The
 * core is node-free; only `node/index.ts` touches `node:fs` and `node:path`.
 */
export default defineConfig({
  entry: {
    index: "src/index.ts",
    "span/index": "src/span/index.ts",
    "tracer/index": "src/tracer/index.ts",
    "otel/index": "src/otel/index.ts",
    "graph/index": "src/graph/index.ts",
    "drift/index": "src/drift/index.ts",
    "attribution/index": "src/attribution/index.ts",
    "loops/index": "src/loops/index.ts",
    "alerts/index": "src/alerts/index.ts",
    "sampling/index": "src/sampling/index.ts",
    "redaction/index": "src/redaction/index.ts",
    "audit/index": "src/audit/index.ts",
    "signing/index": "src/signing/index.ts",
    "mcp/index": "src/mcp/index.ts",
    "glasshouse/index": "src/glasshouse/index.ts",
    "edge/index": "src/edge/index.ts",
    "node/index": "src/node/index.ts",
    "cli/index": "src/cli/index.ts",
  },
  format: ["esm", "cjs"],
  dts: true,
  clean: true,
  sourcemap: true,
  splitting: false,
  treeshake: true,
  target: "node20",
  outDir: "dist",
  outExtension({ format }) {
    return { js: format === "cjs" ? ".cjs" : ".js" };
  },
});
