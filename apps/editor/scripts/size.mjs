// Fails when what a reader downloads outgrows its budget. Sizes are in KB, compressed with gzip. Needs `build:page`.
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";

const dist = join(dirname(fileURLToPath(import.meta.url)), "../dist");
const { outputs } = JSON.parse(readFileSync(join(dist, "meta.json"), "utf8"));
const withStatic = (path, seen = new Set()) => {
  if (seen.has(path)) return seen;
  seen.add(path);
  for (const { path: next, kind, external } of outputs[path].imports)
    if (kind === "import-statement" && !external) withStatic(next, seen);
  return seen;
};
const start = Object.keys(outputs).find((path) => path.endsWith("dist/app.js"));
const first = withStatic(start);
const later = Object.keys(outputs).filter((path) => path.endsWith(".js") && !first.has(path));
const name = (path) => path.split("/").at(-1);
const sum = (paths) =>
  paths.reduce((all, path) => all + gzipSync(readFileSync(join(dist, name(path))), { level: 9 }).length, 0) / 1024;

const downloads = [
  { what: "JavaScript of the whole page, with React and every menu", budget: 200, kb: sum([...first]) },
  { what: "Styles", budget: 20, kb: sum(readdirSync(dist).filter((file) => file === "app.css")) },
  { what: "Rust engine", budget: 350, kb: sum(["vats_wasm_bg.wasm"]) },
  // Loaded for the first code block or equation.
  { what: "Languages and equations", budget: 160, kb: sum(later) },
];
for (const { what, budget, kb } of downloads) {
  if (kb > budget) process.exitCode = 1;
  console.log(`${kb > budget ? "TOO LARGE" : "ok"}  ${what}: ${kb.toFixed(1)} KB of ${budget} KB`);
}
if (process.argv.includes("--parts")) {
  const parts = {};
  for (const path of first)
    for (const [file, { bytesInOutput }] of Object.entries(outputs[path].inputs)) {
      const part =
        file.match(/node_modules\/(?:\.pnpm\/[^/]+\/node_modules\/)?((?:@[^/]+\/)?[^/]+)/)?.[1] ??
        file.split("/src/")[0];
      parts[part] = (parts[part] ?? 0) + bytesInOutput;
    }
  console.log("\nBefore compression:");
  for (const [part, bytes] of Object.entries(parts)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 16))
    console.log(`  ${(bytes / 1024).toFixed(1).padStart(6)} KB  ${part}`);
}
