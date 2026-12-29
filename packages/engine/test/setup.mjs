import { mkdirSync, readFileSync } from "node:fs";
import { build } from "esbuild";
import { Schema } from "prosemirror-model";
import * as converter from "../wasm/vats_convert_wasm.js";
import { Engine, initSync } from "../wasm/vats_wasm.js";

const read = (path) => readFileSync(new URL(path, import.meta.url));
const packageDir = new URL("../", import.meta.url).pathname;

/** Compiles the TypeScript of the package, without the libraries that the tests import as well. */
const compiled = `${packageDir}node_modules/.cache/tests/source-${process.pid}.mjs`;
mkdirSync(`${packageDir}node_modules/.cache/tests`, { recursive: true });
await build({
  stdin: {
    contents: ["schema", "document-schema", "block-ids", "colors"]
      .map((name) => `export * from "./src/${name}";`)
      .join("\n"),
    resolveDir: packageDir,
  },
  outfile: compiled,
  bundle: true,
  packages: "external",
  format: "esm",
});
export const source = await import(compiled);
const { schemaToJson } = source;

initSync({ module: read("../wasm/vats_wasm_bg.wasm") });
converter.initSync({ module: read("../wasm/vats_convert_wasm_bg.wasm") });
export { converter };

/** The schema and showcase document of version 1, whose saved documents must keep working. */
export const schema = new Schema(JSON.parse(read("fixtures/v1-schema.json")));
export const sample = schema.nodeFromJSON(JSON.parse(read("fixtures/v1-sample.json")));

const engines = [];
export const createEngine = (doc) => {
  const engine = new Engine(schemaToJson(doc.type.schema ?? schema), JSON.stringify(doc));
  engines.push(engine);
  return engine;
};
/** Thousands of engines would otherwise fill the memory before the garbage collector gets a turn. */
export const freeEngines = () => {
  for (const engine of engines.splice(0)) engine.free();
};
export const stepsJson = (steps) => JSON.stringify(steps);
export const engineDoc = (engine) => JSON.parse(engine.docJson());
