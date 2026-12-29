import type { Node } from "prosemirror-model";
import { type EditorState, Plugin, PluginKey } from "prosemirror-state";
import { Decoration, DecorationSet, type EditorView } from "prosemirror-view";

type Lowlight = ReturnType<typeof import("lowlight")["createLowlight"]>;
type Token = [from: number, to: number, className: string];
interface Tree {
  type: string;
  value?: string;
  properties?: { className?: string[] };
  children?: Tree[];
}

const LONGEST = 50_000;
let loading: Promise<Lowlight> | null = null;
let lowlight: Lowlight | null = null;

const load = () => {
  loading ??= import("lowlight").then(({ common, createLowlight }) => {
    lowlight = createLowlight(common);
    return lowlight;
  });
  return loading;
};

const tokensOf = (tree: Tree) => {
  const tokens: Token[] = [];
  let pos = 0;
  const visit = (node: Tree, className: string) => {
    const names = [className, ...(node.properties?.className ?? [])].filter(Boolean).join(" ");
    if (node.value !== undefined) {
      if (names) tokens.push([pos, pos + node.value.length, names]);
      pos += node.value.length;
    }
    for (const child of node.children ?? []) visit(child, names);
  };
  visit(tree, "");
  return tokens;
};

/** Code that did not change keeps its colors, so typing only costs the block it happens in. */
const known = new WeakMap<Node, Token[]>();
const highlight = (node: Node) => {
  const language: string | null = node.attrs.language;
  if (!lowlight || !language || !lowlight.registered(language) || node.content.size > LONGEST) return [];
  let tokens = known.get(node);
  if (!tokens) {
    tokens = tokensOf(lowlight.highlight(language, node.textContent) as Tree);
    known.set(node, tokens);
  }
  return tokens;
};

const codeIn = (doc: Node) => {
  const found: [Node, number][] = [];
  doc.descendants((node, pos) => {
    if (node.type.spec.code) found.push([node, pos]);
    return !node.isTextblock;
  });
  return found;
};

const key = new PluginKey<{ blocks: [Node, number][]; colors: DecorationSet }>("vatsHighlight");

const colorsOf = (state: Pick<EditorState, "doc">, blocks: [Node, number][]) =>
  DecorationSet.create(
    state.doc,
    blocks.flatMap(([node, pos]) =>
      highlight(node).map(([from, to, name]) => Decoration.inline(pos + 1 + from, pos + 1 + to, { class: name })),
    ),
  );

/** Colors code. The library for it only loads once a page has code in a known language. */
export const codeHighlight = () => {
  const prepare = (view: EditorView) => {
    const { blocks } = key.getState(view.state) ?? { blocks: [] };
    if (lowlight || !blocks.some(([node]) => node.attrs.language)) return;
    load().then(
      () => {
        if (!view.isDestroyed) view.dispatch(view.state.tr.setMeta(key, true));
      },
      () => {
        // Code stays readable without colors. The next change tries again.
        loading = null;
      },
    );
  };
  return new Plugin({
    key,
    state: {
      init: (_, state) => {
        const blocks = codeIn(state.doc);
        return { blocks, colors: colorsOf(state, blocks) };
      },
      apply(tr, before) {
        if (!tr.docChanged && !tr.getMeta(key)) return before;
        const blocks = codeIn(tr.doc);
        const changed =
          tr.getMeta(key) ||
          blocks.length !== before.blocks.length ||
          blocks.some(([node], i) => node !== before.blocks[i]?.[0]);
        // Typing outside of code only moves the colors along.
        return { blocks, colors: changed ? colorsOf(tr, blocks) : before.colors.map(tr.mapping, tr.doc) };
      },
    },
    props: { decorations: (state) => key.getState(state)?.colors },
    view: (view) => {
      prepare(view);
      return { update: prepare };
    },
  });
};
