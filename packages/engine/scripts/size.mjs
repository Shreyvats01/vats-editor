// Fails when a download outgrows its budget from docs/decisions/ADR-006. Sizes are in KB, compressed with gzip.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { brotliCompressSync, gzipSync } from "node:zlib";
import { build } from "esbuild";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const { outputFiles } = await build({
  entryPoints: [join(root, "src/index.ts")],
  bundle: true,
  minify: true,
  format: "esm",
  target: "es2022",
  write: false,
});

const downloads = [
  { name: "JavaScript for a minimal editor", budget: 130, bytes: outputFiles[0].contents },
  { name: "Rust engine", budget: 350, bytes: readFileSync(join(root, "wasm/vats_wasm_bg.wasm")) },
  // Only loaded to paste, import and export.
  { name: "Markdown and HTML", budget: 400, bytes: readFileSync(join(root, "wasm/vats_convert_wasm_bg.wasm")) },
];
const kb = (bytes) => (bytes.length / 1024).toFixed(1);
for (const { name, budget, bytes } of downloads) {
  const gzip = gzipSync(bytes, { level: 9 });
  const verdict = gzip.length / 1024 <= budget ? "ok" : "TOO LARGE";
  if (verdict !== "ok") process.exitCode = 1;
  console.log(`${verdict}  ${name}: ${kb(gzip)} KB of ${budget} KB (${kb(brotliCompressSync(bytes))} KB with brotli)`);
}
