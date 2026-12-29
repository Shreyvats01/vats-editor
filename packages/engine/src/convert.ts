import type { Node } from "prosemirror-model";
import type { InitInput } from "../wasm/vats_convert_wasm.js";
import * as wasm from "../wasm/vats_convert_wasm.js";
import { documentSchema } from "./document-schema";

export type Format = "markdown" | "html";

/** Rust text cannot hold half an emoji. */
const wellFormed = (text: string) => text.toWellFormed?.() ?? text;

export interface Converter {
  /** Reads a document. Scripts, unsafe links and unknown styles do not come along. */
  read(text: string, format: Format): Node;
  write(doc: Node, format: Format): string;
}

const converter: Converter = {
  read(text, format) {
    const read = format === "html" ? wasm.htmlToDoc : wasm.markdownToDoc;
    return documentSchema.nodeFromJSON(JSON.parse(read(wellFormed(text))));
  },
  write(doc, format) {
    const write = format === "html" ? wasm.docToHtml : wasm.docToMarkdown;
    return write(wellFormed(JSON.stringify(doc)));
  },
};

/** All editors on a page share one converter. */
let loading: Promise<Converter> | null = null;

/** Gets the converter, which is a file of its own. A failed download is tried again the next time. */
export const loadConverter = (source: () => InitInput | Promise<InitInput>): Promise<Converter> => {
  loading ??= (async () => {
    await wasm.default({ module_or_path: await source() });
    return converter;
  })().catch((error) => {
    loading = null;
    throw error;
  });
  return loading;
};
