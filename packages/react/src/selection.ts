import { BlockSelection, alone, documentSchema, isBlock } from "@vats-editor/engine";
import type { MarkType, Node } from "prosemirror-model";
import { AllSelection, type EditorState, NodeSelection, TextSelection } from "prosemirror-state";
import type { EditorView } from "prosemirror-view";

const { nodes, marks } = documentSchema;

/** Whether there are words selected that can be bold, a link and so on. */
export const hasSelectedText = ({ selection }: EditorState) =>
  (selection instanceof TextSelection || selection instanceof AllSelection) &&
  !selection.empty &&
  !selection.$from.parent.type.spec.code;

/** The value of a mark if all of the selection has it, `null` if some of it does not. */
const sharedMark = (state: EditorState, type: MarkType, attr?: string): unknown => {
  const { from, to, empty, $from } = state.selection;
  const markOf = (node: { marks: readonly import("prosemirror-model").Mark[] }) => {
    const mark = type.isInSet(node.marks);
    return mark ? (attr ? mark.attrs[attr] : true) : null;
  };
  if (empty) return markOf({ marks: state.storedMarks ?? $from.marks() });
  let shared: unknown;
  state.doc.nodesBetween(from, to, (node) => {
    if (!node.isText) return true;
    const value = markOf(node);
    shared = shared === undefined || shared === value ? value : null;
    return false;
  });
  return shared ?? null;
};

export const activeMarks = (state: EditorState) => ({
  bold: Boolean(sharedMark(state, marks.bold)),
  italic: Boolean(sharedMark(state, marks.italic)),
  underline: Boolean(sharedMark(state, marks.underline)),
  strike: Boolean(sharedMark(state, marks.strike)),
  code: Boolean(sharedMark(state, marks.code)),
  link: Boolean(sharedMark(state, marks.link)),
});
export const activeColors = (state: EditorState) => ({
  text: sharedMark(state, marks.textStyle, "color") as string | null,
  highlight: sharedMark(state, marks.highlight, "color") as string | null,
});

/** Colors the selected words, or all words in the selected blocks. */
export const setColor = (view: EditorView, kind: "text" | "highlight", color: string | null) => {
  const type = kind === "text" ? marks.textStyle : marks.highlight;
  const { state } = view;
  const { from, to, empty } = state.selection;
  const { tr } = state;
  if (empty) view.dispatch(color ? tr.addStoredMark(type.create({ color })) : tr.removeStoredMark(type));
  else view.dispatch(alone(color ? tr.addMark(from, to, type.create({ color })) : tr.removeMark(from, to, type)));
};

/** What kind of block each text in the selection is, such as `heading 2` or `bulletList`. */
export const blockKinds = (state: EditorState) => {
  const kinds = new Set<string>();
  const { from, to } = state.selection;
  state.doc.nodesBetween(from, to, (node, pos, parent, index) => {
    // The end of a selection can touch the next line without holding any of it.
    if (to > from && (to === pos || (node.isTextblock && from < pos && to === pos + 1))) return false;
    if (!node.isTextblock) {
      if (node.isAtom) kinds.add(node.type.name);
      return true;
    }
    const $inside = state.doc.resolve(pos);
    const item = parent && index === 0 && !isBlock(node, parent, index);
    if (item) kinds.add($inside.node(-1).type === nodes.orderedList ? "orderedItem" : parent.type.name);
    else if (node.type === nodes.heading) kinds.add(`heading ${node.attrs.level}`);
    else if (node.type === nodes.paragraph && parent?.type === nodes.blockquote) kinds.add("blockquote");
    else kinds.add(node.type.name);
    return false;
  });
  return [...kinds];
};

/** The single image that is selected, if there is one. */
export const selectedImage = ({ selection }: EditorState): { node: Node; pos: number } | null => {
  const { from, to } = selection;
  if (!(selection instanceof NodeSelection || selection instanceof BlockSelection)) return null;
  const node = selection.$from.nodeAfter;
  return node?.type === nodes.image && to - from === node.nodeSize ? { node, pos: from } : null;
};

/** Selects one block, unless it is one of several that are selected already. */
export const selectBlockAt = (view: EditorView, pos: number) => {
  const { doc, selection, tr } = view.state;
  const node = doc.nodeAt(pos);
  if (!node) return;
  const isSelected =
    selection instanceof BlockSelection && selection.from <= pos && selection.to >= pos + node.nodeSize;
  if (isSelected) return;
  const block = BlockSelection.around(doc.resolve(pos), doc.resolve(pos + node.nodeSize));
  if (block) view.dispatch(tr.setSelection(block));
};

/** Where the selected words are on the screen, as an anchor for a menu. */
export const selectionAnchor = (view: EditorView, from?: number, to?: number) => ({
  contextElement: view.dom,
  getBoundingClientRect() {
    const { selection, doc } = view.state;
    const [start, end] = [from ?? selection.from, to ?? selection.to].map((pos) => Math.min(pos, doc.content.size));
    const [first, last] = [view.coordsAtPos(start ?? 0, 1), view.coordsAtPos(end ?? 0, -1)];
    const isLine = Math.abs(first.top - last.top) < 4;
    const page = view.dom.getBoundingClientRect();
    const [left, right] = isLine ? [first.left, Math.max(first.left, last.right)] : [first.left, page.right];
    return new DOMRect(left, first.top, right - left, Math.max(last.bottom, first.bottom) - first.top);
  },
});
