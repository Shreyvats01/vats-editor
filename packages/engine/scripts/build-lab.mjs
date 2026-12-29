// Builds the lab page. `--serve` keeps it running on port 3200 (or LAB_PORT) for the browser tests.
import { cpSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { build, context } from "esbuild";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const lab = join(root, "lab");
const dist = join(lab, "dist");
const files = ["vats_wasm_bg.wasm", "vats_convert_wasm_bg.wasm"];
mkdirSync(dist, { recursive: true });

const options = {
  entryPoints: [join(lab, "main.ts")],
  bundle: true,
  minify: true,
  format: "esm",
  target: "es2022",
  logLevel: "warning",
  write: false,
};
const page = async (define) => {
  const { outputFiles } = await build({ ...options, define });
  // The script goes in through a function, because `$&` in it would otherwise be filled in.
  return readFileSync(join(lab, "index.html"), "utf8")
    .replace("/* styles */", () => readFileSync(join(lab, "style.css"), "utf8"))
    .replace("/* script */", () => outputFiles[0].text.replaceAll("</script", "<\\/script"));
};

for (const name of files) cpSync(join(root, "wasm", name), join(dist, name));
writeFileSync(join(dist, "index.html"), await page({}));
// Everything in a single file, to open on a phone.
const base64 = Object.fromEntries(files.map((name) => [name, readFileSync(join(root, "wasm", name), "base64")]));
writeFileSync(join(dist, "phone.html"), await page({ WASM_BASE64: JSON.stringify(base64) }));

if (process.argv.includes("--serve")) {
  const server = await context({ entryPoints: [], outdir: dist });
  await server.serve({ servedir: dist, port: Number(process.env.LAB_PORT ?? 3200) });
}
