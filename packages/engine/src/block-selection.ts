import type { Node, ResolvedPos } from "prosemirror-model";
import { type Command, type EditorState, Plugin, Selection, TextSelection } from "prosemirror-state";
import type { Mappable } from "prosemirror-transform";
import { Decoration, DecorationSet } from "prosemirror-view";
import { isBlock, isItem } from "./block-ids";

type Direction = -1 | 1;

/**
 * Selected text can end at the very start of a line, which then holds none of it. This is where it ends without
 * that line. The engine leaves such a line alone too.
 */
const withoutNextLine = ($from: ResolvedPos, $to: ResolvedPos): ResolvedPos => {
  let { depth } = $to;
  if (!$to.parent.inlineContent || $to.parentOffset > 0 || $to.before(depth) < $from.pos) return $to;
  while (depth > 1 && $to.index(depth - 1) === 0 && $to.before(depth - 1) > $from.pos) depth--;
  return $to.doc.resolve($to.before(depth));
};

/** One or more neighbouring blocks, selected as a whole. */
export class BlockSelection extends Selection {
  constructor($anchor: ResolvedPos, $head = $anchor) {
    super($anchor, $head);
    this.visible = false;
  }

  /** The blocks that a stretch of the document touches, in the innermost parent that holds them all. */
  static around($anchor: ResolvedPos, $head: ResolvedPos): BlockSelection | null {
    const [$from, $end] = $anchor.pos <= $head.pos ? [$anchor, $head] : [$head, $anchor];
    const $to = withoutNextLine($from, $end);
    let depth = $from.sharedDepth($to.pos);
    if ($from.node(depth).inlineContent) depth--;
    if (depth < 0) return null;
    let first = $from.index(depth);
    let last = $to.index(depth) - ($to.depth === depth && $to.pos > $from.pos ? 1 : 0);
    // The first paragraph of a list item stands for the item.
    if (first === 0 && isItem($from.node(depth))) {
      depth--;
      first = $from.index(depth);
      last = first;
    }
    return BlockSelection.#of($from, depth, first, last, $anchor.pos <= $head.pos ? 1 : -1);
  }

  static #of($pos: ResolvedPos, depth: number, first: number, last: number, direction: Direction) {
    const parent = $pos.node(depth);
    if (first > last || last >= parent.childCount) return null;
    let start = $pos.posAtIndex(first, depth);
    let end = $pos.posAtIndex(last + 1, depth);
    // Of a list, the items are the blocks.
    if (first === last && parent.child(first).type.isInGroup("list")) {
      start++;
      end--;
    }
    const doc = $pos.node(0);
    const [anchor, head] = direction > 0 ? [start, end] : [end, start];
    return new BlockSelection(doc.resolve(anchor), doc.resolve(head));
  }

  static override fromJSON(doc: Node, { anchor, head }: { anchor: number; head: number }) {
    return new BlockSelection(doc.resolve(anchor), doc.resolve(head));
  }

  get #direction(): Direction {
    return this.anchor <= this.head ? 1 : -1;
  }

  /** Grows or shrinks the selection by one block, on the side that moves. */
  extended(direction: Direction): BlockSelection | null {
    const { $from, $to } = this;
    const first = $from.index();
    const last = $to.index() - 1;
    if (first < last && direction !== this.#direction) {
      const [start, end] = direction > 0 ? [first + 1, last] : [first, last - 1];
      return BlockSelection.#of($from, $from.depth, start, end, this.#direction);
    }
    for (let depth = $from.depth; depth >= 0; depth--) {
      const parent = $from.node(depth);
      let [start, end] = depth === $from.depth ? [first, last] : [$from.index(depth), $from.index(depth)];
      if (direction > 0) end++;
      else start--;
      if (start < 0 || end >= parent.childCount) continue;
      if (start === 0 && isItem(parent)) return BlockSelection.around($from.doc.resolve($from.before(depth)), $from);
      return BlockSelection.#of($from, depth, start, end, direction);
    }
    return null;
  }

  /** The next block in reading order, which can be one inside this block. */
  next(direction: Direction): BlockSelection | null {
    const { doc } = this.$from;
    const lastBlock = this.$to.posAtIndex(this.$to.index() - 1);
    let found: number | null = null;
    doc.descendants((node, pos, parent, index) => {
      if (isBlock(node, parent, index)) {
        if (direction < 0 && pos < this.from) found = pos;
        if (direction > 0 && pos > lastBlock) found ??= pos;
      }
      return !node.isTextblock;
    });
    return found === null ? null : BlockSelection.around(doc.resolve(found), doc.resolve(found));
  }

  eq(other: Selection) {
    return other instanceof BlockSelection && other.anchor === this.anchor && other.head === this.head;
  }

  map(doc: Node, mapping: Mappable): Selection {
    const $anchor = doc.resolve(mapping.map(this.anchor, this.#direction));
    const $head = doc.resolve(mapping.map(this.head, -this.#direction));
    const whole = $anchor.pos !== $head.pos && $anchor.sameParent($head) && !$anchor.parent.inlineContent;
    return whole ? new BlockSelection($anchor, $head) : Selection.near($head, -1);
  }

  toJSON() {
    return { type: "blocks", anchor: this.anchor, head: this.head };
  }

  override getBookmark() {
    const { anchor, head } = this;
    const bookmark = (anchor: number, head: number) => ({
      map: (mapping: Mappable) => bookmark(mapping.map(anchor), mapping.map(head)),
      resolve: (doc: Node) => selectionAt(doc, anchor, head),
    });
    return bookmark(anchor, head);
  }
}
Selection.jsonID("blocks", BlockSelection);

/** The selection for two positions: text if they are in text, and otherwise the blocks between them. */
export const selectionAt = (doc: Node, anchor: number, head: number): Selection => {
  const [$anchor, $head] = [doc.resolve(anchor), doc.resolve(head)];
  if ($anchor.parent.inlineContent && $head.parent.inlineContent) return new TextSelection($anchor, $head);
  const blocks = $anchor.pos !== $head.pos && $anchor.sameParent($head) ? BlockSelection.around($anchor, $head) : null;
  return blocks ?? TextSelection.between($anchor, $head);
};

const select =
  (find: (state: EditorState) => Selection | null): Command =>
  (state, dispatch) => {
    const selection = find(state);
    if (!selection) return false;
    dispatch?.(state.tr.setSelection(selection).scrollIntoView());
    return true;
  };

/** Selects the blocks that the cursor or the selected text is in. */
export const selectBlocks = select(({ selection }) =>
  selection instanceof BlockSelection ? null : BlockSelection.around(selection.$anchor, selection.$head),
);

/** These only apply while blocks are selected. */
export const selectNextBlock = (direction: Direction) =>
  select(({ selection }) => (selection instanceof BlockSelection ? (selection.next(direction) ?? selection) : null));
export const extendBlocks = (direction: Direction) =>
  select(({ selection }) =>
    selection instanceof BlockSelection ? (selection.extended(direction) ?? selection) : null,
  );

/** Puts the cursor at the end of the text of the selected block. */
export const editBlock = select(({ doc, selection }) => {
  if (!(selection instanceof BlockSelection)) return null;
  const inside = Selection.findFrom(doc.resolve(selection.from), 1, true);
  return inside && inside.from < selection.to ? TextSelection.create(doc, inside.$from.end()) : null;
});

/** Marks the selected blocks with the class `vats-selected`. */
export const blockSelection = () =>
  new Plugin({
    props: {
      // Typing over whole blocks would delete them. Enter goes into the text first.
      handleTextInput: ({ state }) => state.selection instanceof BlockSelection,
      // On Android, Enter on a keyboard is only announced this way.
      handleKeyPress: ({ state, dispatch }, event) => event.key === "Enter" && editBlock(state, dispatch),
      // Phones keep a selection when it is tapped, so the cursor would never get into the block.
      handleClick(view, pos) {
        const { doc, selection, tr } = view.state;
        const $pos = doc.resolve(pos);
        if (!(selection instanceof BlockSelection) || !$pos.parent.inlineContent) return false;
        view.dispatch(tr.setSelection(new TextSelection($pos)));
        return true;
      },
      decorations({ doc, selection }) {
        if (!(selection instanceof BlockSelection)) return null;
        const blocks: Decoration[] = [];
        doc.nodesBetween(selection.from, selection.to, (node, pos) => {
          if (pos < selection.from) return true;
          blocks.push(Decoration.node(pos, pos + node.nodeSize, { class: "vats-selected" }));
          return false;
        });
        return DecorationSet.create(doc, blocks);
      },
    },
  });
