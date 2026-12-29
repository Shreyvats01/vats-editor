// Builds the demo into `dist`. `--serve` keeps it running on port 3300 (or DEMO_PORT) for the browser tests.
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { dirname, extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const wasm = join(root, "node_modules/@vats-editor/engine/wasm");
const dist = join(root, "dist");
const files = ["vats_wasm_bg.wasm", "vats_convert_wasm_bg.wasm"];
rmSync(dist, { recursive: true, force: true });
mkdirSync(dist, { recursive: true });

const options = {
  absWorkingDir: root,
  entryPoints: { app: "src/main.tsx" },
  bundle: true,
  minify: true,
  format: "esm",
  target: "es2022",
  jsx: "automatic",
  logLevel: "warning",
  outdir: dist,
};
const html = readFileSync(join(root, "index.html"), "utf8");
const page = (styles, script) => html.replace("<!-- styles -->", () => styles).replace("<!-- script -->", () => script);
// Every browser that can run the editor reads this format of KaTeX's fonts, so the others stay out.
const oneFontFormat = {
  name: "one-font-format",
  setup: ({ onLoad }) =>
    onLoad({ filter: /katex(\.min)?\.css$/ }, ({ path }) => ({
      contents: readFileSync(path, "utf8").replace(/,url\([^)]+\.(woff|ttf)\) format\("(woff|truetype)"\)/g, ""),
      loader: "css",
    })),
};

const inOneFile = async () => {
  const base64 = Object.fromEntries(files.map((name) => [name, readFileSync(join(wasm, name), "base64")]));
  const { outputFiles } = await build({
    ...options,
    write: false,
    loader: { ".woff2": "dataurl" },
    plugins: [oneFontFormat],
    define: { WASM_BASE64: JSON.stringify(base64) },
  });
  const text = (type) => outputFiles.find(({ path }) => path.endsWith(type))?.text ?? "";
  writeFileSync(
    join(dist, "one-file.html"),
    page(
      `<style>${text(".css")}</style>`,
      `<script type="module">${text(".js").replaceAll("</script", "<\\/script")}</script>`,
    ),
  );
};

await Promise.all([
  build({ ...options, splitting: true, metafile: true, loader: { ".woff2": "file" }, plugins: [oneFontFormat] }).then(
    ({ metafile }) => writeFileSync(join(dist, "meta.json"), JSON.stringify(metafile)),
  ),
  inOneFile(),
]);
for (const name of files) cpSync(join(wasm, name), join(dist, name));
writeFileSync(
  join(dist, "index.html"),
  page('<link rel="stylesheet" href="app.css" />', '<script type="module" src="app.js"></script>'),
);

if (process.argv.includes("--serve")) {
  const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".wasm": "application/wasm" };
  const server = createServer(({ method, url }, response) => {
    const path = normalize(new URL(url ?? "/", "http://localhost").pathname);
    const file = path === "/" ? "index.html" : path.slice(1);
    try {
      if (method !== "GET" || file.startsWith("..")) throw new Error("There is nothing to upload to");
      const content = readFileSync(join(dist, file));
      response.writeHead(200, { "content-type": types[extname(file)] ?? "application/octet-stream" }).end(content);
    } catch {
      response.writeHead(404).end();
    }
  });
  server.listen(Number(process.env.DEMO_PORT ?? 3300));
}
