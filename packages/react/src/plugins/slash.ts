import { CONTINUES } from "@vats-editor/engine";
import { type EditorState, Plugin, PluginKey, type Transaction } from "prosemirror-state";
import type { EditorView } from "prosemirror-view";

export interface SlashState {
  /** Where the slash is. */
  from: number;
  /** The end of what was typed after it. */
  to: number;
  query: string;
  /** Opened with a button, so the slash was not typed and goes away with the menu. */
  byButton: boolean;
}

/** What the menu does with keys while the cursor stays in the text. */
export interface SlashKeys {
  move(by: 1 | -1): void;
  /** Whether there was something to choose. */
  choose(): boolean;
}

const key = new PluginKey<SlashState | null>("vatsSlash");
const LONGEST = 40;

export const slashState = (state: EditorState) => key.getState(state) ?? null;

/** Input methods for Chinese and Japanese type the wide one. */
const isSlash = (char: string) => char === "/" || char === "／";

const wasTyped = (tr: Transaction) => {
  const { selection, doc } = tr;
  if (!tr.docChanged || tr.getMeta("paste") || !selection.empty) return false;
  const { $from } = selection;
  if (!$from.parent.isTextblock || $from.parent.type.spec.code || $from.marks().some((mark) => mark.type.spec.code))
    return false;
  const before = $from.parent.textBetween(0, $from.parentOffset, undefined, "\ufffc");
  if (!isSlash(before.slice(-1)) || !/^[\s(]?$/.test(before.slice(-2, -1))) return false;
  // Deleting up to a slash that was there already is not typing one.
  return tr.steps.length > 0 && doc.content.size > tr.before.content.size;
};

const follow = (state: SlashState, tr: Transaction): SlashState | null => {
  const from = tr.mapping.map(state.from, -1);
  const { $from, empty } = tr.selection;
  if (!empty || $from.pos <= from || $from.start() > from) return null;
  const text = $from.parent.textBetween(from - $from.start(), $from.parentOffset, undefined, "\ufffc");
  if (!isSlash(text.charAt(0)) || text.length > LONGEST || text.includes("\ufffc")) return null;
  return { ...state, from, to: $from.pos, query: text.slice(1) };
};

/** Opens a menu once somebody types a slash. The menu itself is drawn elsewhere. */
export const slashTrigger = (keys: { current: SlashKeys | null }, matches: (query: string) => boolean) =>
  new Plugin<SlashState | null>({
    key,
    state: {
      init: () => null,
      apply(tr, open) {
        const change: { open: boolean } | undefined = tr.getMeta(key);
        if (change && !change.open) return null;
        const to = tr.selection.from;
        if (change?.open) return { from: to - 1, to, query: "", byButton: true };
        const next = open && follow(open, tr);
        // Words after a slash that no block is called are part of the text.
        if (next) return next.query.includes(" ") && !matches(next.query) ? null : next;
        return wasTyped(tr) ? { from: to - 1, to, query: "", byButton: false } : null;
      },
    },
    props: {
      handleKeyDown(view, event) {
        if (!slashState(view.state) || !keys.current || event.isComposing) return false;
        const plain = !event.ctrlKey && !event.metaKey && !event.altKey;
        if (event.key === "ArrowDown" && plain) keys.current.move(1);
        else if (event.key === "ArrowUp" && plain) keys.current.move(-1);
        else if (event.key === "Escape") closeSlash(view);
        else if ((event.key === "Enter" || event.key === "Tab") && plain && !event.shiftKey)
          return keys.current.choose();
        else return false;
        return true;
      },
      handleDOMEvents: {
        blur: (view) => {
          if (slashState(view.state)) closeSlash(view);
          return false;
        },
      },
    },
  });

export const openSlash = (view: EditorView) => {
  view.dispatch(view.state.tr.insertText("/").setMeta(key, { open: true }).scrollIntoView());
  view.focus();
};

export const closeSlash = (view: EditorView) => {
  const open = slashState(view.state);
  if (!open) return;
  const tr = view.state.tr.setMeta(key, { open: false });
  if (open.byButton && !open.query) tr.delete(open.from, open.to);
  view.dispatch(tr);
};

/** Takes the slash and the words after it away, before the chosen command runs. */
export const clearSlash = (view: EditorView) => {
  const open = slashState(view.state);
  if (open)
    view.dispatch(view.state.tr.delete(open.from, open.to).setMeta(key, { open: false }).setMeta(CONTINUES, true));
};
