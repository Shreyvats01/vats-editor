import { readFileSync } from "node:fs";
import { build } from "esbuild";
import { Schema } from "prosemirror-model";
import { Engine, initSync } from "../wasm/vats_wasm.js";

const read = (path) => readFileSync(new URL(path, import.meta.url));
const { outputFiles } = await build({
  entryPoints: [new URL("../src/schema.ts", import.meta.url).pathname],
  write: false,
  format: "esm",
});
const { schemaToJson } = await import(`data:text/javascript,${encodeURIComponent(outputFiles[0].text)}`);

initSync({ module: read("../wasm/vats_wasm_bg.wasm") });

/** The schema and showcase document of version 1, whose saved documents must keep working. */
export const schema = new Schema(JSON.parse(read("fixtures/v1-schema.json")));
export const sample = schema.nodeFromJSON(JSON.parse(read("fixtures/v1-sample.json")));

const engines = [];
export const createEngine = (doc) => {
  const engine = new Engine(schemaToJson(schema), JSON.stringify(doc));
  engines.push(engine);
  return engine;
};
/** Thousands of engines would otherwise fill the memory before the garbage collector gets a turn. */
export const freeEngines = () => {
  for (const engine of engines.splice(0)) engine.free();
};
export const stepsJson = (steps) => JSON.stringify(steps);
export const engineDoc = (engine) => JSON.parse(engine.docJson());
