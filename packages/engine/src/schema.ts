import type { AttributeSpec, MarkSpec, NodeSpec, Schema } from "prosemirror-model";

const NODE_KEYS = [
  "content",
  "marks",
  "group",
  "inline",
  "atom",
  "defining",
  "definingAsContext",
  "definingForContent",
  "isolating",
  "code",
  "whitespace",
  "linebreakReplacement",
] as const;
const MARK_KEYS = ["inclusive", "excludes", "group", "spanning"] as const;

const attributes = (attrs: NodeSpec["attrs"] = {}) =>
  Object.fromEntries(
    Object.entries(attrs).map(([name, { default: value }]: [string, AttributeSpec]) => [
      name,
      // Without a default, the attribute is required.
      value === undefined ? {} : { default: value },
    ]),
  );

const pick = <Spec extends NodeSpec | MarkSpec>(spec: Spec, keys: readonly string[]) => ({
  ...Object.fromEntries(keys.filter((key) => spec[key] != null).map((key) => [key, spec[key]])),
  attrs: attributes(spec.attrs),
});

/** Describes a schema to the engine. Rendering and parsing rules stay in the browser. */
export const schemaToJson = (schema: Schema): string =>
  JSON.stringify({
    topNode: schema.topNodeType.name,
    nodes: Object.fromEntries(
      Object.values(schema.nodes).map((type) => [
        type.name,
        { ...pick(type.spec, NODE_KEYS), whitespace: type.whitespace === "pre" ? "pre" : undefined },
      ]),
    ),
    marks: Object.fromEntries(Object.values(schema.marks).map((type) => [type.name, pick(type.spec, MARK_KEYS)])),
  });
