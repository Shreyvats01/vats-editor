import { BlockSelection, documentSchema, selectBlocks } from "@vats-editor/engine";
import { keymap } from "prosemirror-keymap";
import { type EditorState, NodeSelection, Plugin, Selection, TextSelection, type Transaction } from "prosemirror-state";
import type { EditorView } from "prosemirror-view";
import { isMac } from "../dom";

const { nodes } = documentSchema;

const newLastLine = (state: EditorState): Transaction => {
  const { doc, tr } = state;
  tr.insert(doc.content.size, nodes.paragraph.create());
  return tr.setSelection(Selection.atEnd(tr.doc)).scrollIntoView();
};

/** Down from the last block, if that is code or something without text, starts a new line. */
const leaveLast = (state: EditorState, view?: EditorView) => {
  const { selection, doc } = state;
  const last = doc.lastChild;
  if (!last || selection.to < doc.content.size - 1) return false;
  if (selection instanceof NodeSelection || selection instanceof BlockSelection) return last.isAtom;
  return selection.empty && Boolean(last.type.spec.code) && view?.endOfTextblock("down") !== false;
};

/**
 * ProseMirror focuses the page when the mouse goes down, and selects an image once it is up. In between, Safari
 * scrolls to the old selection, which is the start of the page if nobody has written there yet.
 */
const selectBeforeFocus = (view: EditorView, event: MouseEvent) => {
  if (view.hasFocus() || (event.target as Element).closest?.("input, textarea, select, button")) return false;
  const inside = view.posAtCoords({ left: event.clientX, top: event.clientY })?.inside ?? -1;
  const node = inside < 0 ? null : view.state.doc.nodeAt(inside);
  if (!node?.isAtom || !node.isBlock || !NodeSelection.isSelectable(node)) return false;
  // WebKit also puts a caret where the mouse went, which replaces this selection. Stop that here.
  event.preventDefault();
  view.dispatch(view.state.tr.setSelection(NodeSelection.create(view.state.doc, inside)).setMeta("pointer", true));
  view.focus();
  return false;
};

export interface PageActions {
  link(): boolean;
  blockMenu(): boolean;
  find(replace: boolean): void;
  toolbar(): boolean;
  equation(pos: number): void;
  /** Goes up from the first line. Answers whether there is something above the page. */
  above(): boolean;
}

/** The keys and clicks that open something, or lead in and out of the text. */
export const pageBehavior = (actions: PageActions) => [
  keymap({
    "Mod-k": () => actions.link(),
    "Mod-/": (state, dispatch) => {
      if (!(state.selection instanceof BlockSelection)) selectBlocks(state, dispatch);
      return actions.blockMenu();
    },
    "Mod-f": () => {
      actions.find(false);
      return true;
    },
    [isMac ? "Mod-Alt-f" : "Mod-h"]: () => {
      actions.find(true);
      return true;
    },
    "Alt-F10": () => actions.toolbar(),
    Enter: ({ selection }) => {
      if (!(selection instanceof NodeSelection) || selection.node.type !== nodes.math) return false;
      actions.equation(selection.from);
      return true;
    },
    ArrowDown: (state, dispatch, view) => {
      if (!leaveLast(state, view)) return false;
      dispatch?.(newLastLine(state));
      return true;
    },
    ArrowUp: (state, _dispatch, view) => {
      const { selection } = state;
      const isFirst = selection instanceof TextSelection && selection.empty && selection.$from.index(0) === 0;
      return isFirst && selection.$from.pos <= (state.doc.firstChild?.nodeSize ?? 0) && view?.endOfTextblock("up")
        ? selection.$from.sharedDepth(1) > 0 && actions.above()
        : false;
    },
  }),
  new Plugin({
    props: {
      handleDOMEvents: {
        mousedown(view, event) {
          if (!view.editable || event.button !== 0) return false;
          if (event.target !== view.dom) return selectBeforeFocus(view, event);
          const last = view.state.doc.lastChild;
          const bottom = view.dom.lastElementChild?.getBoundingClientRect().bottom ?? 0;
          if (!last || event.clientY <= bottom) return false;
          event.preventDefault();
          const isFree = last.type === nodes.paragraph && !last.content.size;
          const { state } = view;
          view.dispatch(isFree ? state.tr.setSelection(Selection.atEnd(state.doc)) : newLastLine(state));
          view.focus();
          return true;
        },
        click(view, event) {
          const target = event.target as Element;
          const math = target.closest?.(".vats-math");
          if (math && view.editable) {
            const pos = view.posAtDOM(math, 0, -1);
            view.dispatch(view.state.tr.setSelection(NodeSelection.create(view.state.doc, pos)));
            actions.equation(pos);
            return true;
          }
          const anchor = target.closest?.("a[href]");
          if (!anchor || !view.dom.contains(anchor)) return false;
          const opens = !view.editable || event.metaKey || event.ctrlKey || anchor.closest("[contenteditable=false]");
          // While editing, a click puts the cursor into the words of the link.
          event.preventDefault();
          if (opens) window.open((anchor as HTMLAnchorElement).href, "_blank", "noopener,noreferrer");
          return true;
        },
      },
    },
  }),
];
