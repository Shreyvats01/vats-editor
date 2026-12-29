import type { Node } from "prosemirror-model";
import { Plugin } from "prosemirror-state";
import { Decoration, DecorationSet } from "prosemirror-view";

const isEmpty = (node: Node) => node.isTextblock && node.content.size === 0 && !node.type.spec.code;

const nameOf = (node: Node, text: string) => {
  if (node.type.name === "heading") return `Heading ${node.attrs.level}`;
  return text;
};

/** Says what an empty line is for, but only where the cursor is. An empty page always says so. */
export const placeholder = (text: () => string) =>
  new Plugin({
    props: {
      decorations({ doc, selection }) {
        const only = doc.childCount === 1 ? doc.firstChild : null;
        if (only && isEmpty(only))
          return DecorationSet.create(doc, [
            Decoration.node(0, only.nodeSize, { class: "vats-empty", "data-placeholder": nameOf(only, text()) }),
          ]);
        const { $from, empty } = selection;
        if (!empty || !$from.depth || !isEmpty($from.parent)) return null;
        const parent = $from.node($from.depth - 1).type.name;
        const words = parent === "taskItem" ? "To-do" : parent === "listItem" ? "List" : text();
        const from = $from.before();
        return DecorationSet.create(doc, [
          Decoration.node(from, from + 2, { class: "vats-empty", "data-placeholder": nameOf($from.parent, words) }),
        ]);
      },
    },
  });
