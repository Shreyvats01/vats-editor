import {
  baseKeymap,
  chainCommands,
  createParagraphNear,
  liftEmptyBlock,
  newlineInCode,
  splitBlock,
} from "prosemirror-commands";
import { InputRule, inputRules, textblockTypeInputRule, undoInputRule } from "prosemirror-inputrules";
import type { MarkType, NodeType } from "prosemirror-model";
import { liftListItem, splitListItem } from "prosemirror-schema-list";
import { type Command, Plugin, TextSelection } from "prosemirror-state";
import { canJoin, findWrapping } from "prosemirror-transform";
import type { EditorView } from "prosemirror-view";
import { isItem } from "./block-ids";
import { type DocumentSchema, documentSchema } from "./document-schema";

const { nodes, marks }: DocumentSchema = documentSchema;

const wrapRule = (pattern: RegExp, type: NodeType, attrsOf?: (match: RegExpMatchArray) => Record<string, unknown>) =>
  new InputRule(pattern, (state, match, start, end) => {
    const tr = state.tr.delete(start, end);
    // A list item starts with plain text.
    if (type.isInGroup("list")) tr.setBlockType(start, start, nodes.paragraph);
    const range = tr.doc.resolve(start).blockRange();
    const attrs = attrsOf?.(match) ?? {};
    const wrapping = range && findWrapping(range, type, attrs);
    if (!wrapping) return null;
    // Attributes such as `checked` belong to the item, not to the list.
    const inner = wrapping.at(-1);
    if (inner) inner.attrs = { ...inner.type.create(attrs).attrs };
    tr.wrap(range, wrapping);
    const before = tr.doc.resolve(start - 1).nodeBefore;
    const follows =
      type !== nodes.orderedList || before?.childCount === Number(attrs.start) - (before?.attrs.start ?? 1);
    if (before?.type === type && type.isInGroup("list") && follows && canJoin(tr.doc, start - 1)) tr.join(start - 1);
    return tr;
  });

const dividerRule = new InputRule(/^(?:---|\u2014-|___\s|\*\*\*\s)$/, (state, _match, start) => {
  const $start = state.doc.resolve(start);
  if (isItem($start.node(-1)) && $start.index(-1) === 0) return null;
  const tr = state.tr.replaceRangeWith($start.before(), $start.after(), nodes.horizontalRule.create());
  const after = tr.mapping.map($start.after());
  if (!tr.doc.resolve(after).nodeAfter?.isTextblock) tr.insert(after, nodes.paragraph.create());
  return tr.setSelection(TextSelection.near(tr.doc.resolve(after + 1)));
});

/** `mark` around words, which turns them into that mark once the closing one is typed. */
const markRule = (mark: string, type: MarkType) => {
  const quoted = mark.replace(/[*_~`=]/g, "\\$&");
  const char = quoted.slice(0, 2);
  const pattern = new RegExp(`(?:^|[^${char}\\w])(${quoted}([^\\s${char}](?:[^${char}]*[^\\s${char}])?)${quoted})$`);
  return new InputRule(
    pattern,
    (state, match, matchStart, end) => {
      const [all, whole = "", words = ""] = match;
      const start = matchStart + all.length - whole.length;
      const from = start + mark.length;
      // What was typed last is not on the page yet. That has to be the closing mark, and nothing else.
      if (from + words.length > end || !state.doc.resolve(start).parent.type.allowsMarkType(type)) return null;
      return state.tr
        .addMark(from, from + words.length, type.create())
        .delete(from + words.length, end)
        .delete(start, from)
        .removeStoredMark(type);
    },
    { inCodeMark: false },
  );
};

/** What turns into something else while typing, as in Markdown. */
export const typingRules = () =>
  inputRules({
    rules: [
      textblockTypeInputRule(/^(#{1,3})\s$/, nodes.heading, (match) => ({ level: match[1]?.length })),
      textblockTypeInputRule(/^```([\w+#-]*)\s$/, nodes.codeBlock, (match) => ({ language: match[1] || null })),
      wrapRule(/^\s*[-+*]\s$/, nodes.bulletList),
      wrapRule(/^\s*(\d{1,9})[.)]\s$/, nodes.orderedList, (match) => ({ start: Number(match[1]) })),
      wrapRule(/^\s*\[([ xX]?)\]\s$/, nodes.taskList, (match) => ({ checked: /x/i.test(match[1] ?? "") })),
      wrapRule(/^\s*>\s$/, nodes.blockquote),
      dividerRule,
      ...["**", "__"].map((mark) => markRule(mark, marks.bold)),
      ...["*", "_"].map((mark) => markRule(mark, marks.italic)),
      markRule("~~", marks.strike),
      markRule("==", marks.highlight),
      markRule("`", marks.code),
    ],
  });

const atStart: Command = ({ selection }) => {
  const cursor = selection instanceof TextSelection ? selection.$cursor : null;
  return cursor?.parentOffset === 0;
};
/** At the start of a list item, Backspace takes away the bullet first, and joins lines after that. */
const leaveList: Command = (state, dispatch) => {
  const { $from } = state.selection;
  if (!atStart(state) || $from.depth < 2 || $from.index(-1) !== 0 || !isItem($from.node(-1))) return false;
  return liftListItem($from.node(-1).type)(state, dispatch);
};
/** In the same way, a heading turns into text first. */
const toText: Command = (state, dispatch) => {
  const { $from } = state.selection;
  if (!atStart(state) || $from.parent.type === nodes.paragraph) return false;
  if ($from.parent.type === nodes.codeBlock && $from.parent.content.size) return false;
  dispatch?.(state.tr.setNodeMarkup($from.before(), nodes.paragraph, { id: $from.parent.attrs.id }));
  return true;
};

const lineBreak: Command = (state, dispatch) => {
  dispatch?.(state.tr.replaceSelectionWith(nodes.hardBreak.create()).scrollIntoView());
  return true;
};

const TAB = "  ";
const indentCode: Command = ({ selection, tr }, dispatch) => {
  if (!selection.$from.parent.type.spec.code || !selection.empty) return false;
  dispatch?.(tr.insertText(TAB).scrollIntoView());
  return true;
};
const outdentCode: Command = ({ selection: { $from, empty }, tr }, dispatch) => {
  if (!$from.parent.type.spec.code || !empty) return false;
  const before = $from.parent.textContent.slice(0, $from.parentOffset);
  const line = $from.pos - before.length + before.lastIndexOf("\n") + 1;
  const spaces = /^ {0,2}/.exec($from.parent.textContent.slice(before.lastIndexOf("\n") + 1))?.[0].length ?? 0;
  if (spaces) dispatch?.(tr.delete(line, line + spaces));
  return true;
};

/** Keys that split, join and indent. They work on the page itself, so also before the engine has loaded. */
export const typingKeys: Record<string, Command> = {
  ...baseKeymap,
  Enter: chainCommands(
    newlineInCode,
    splitListItem(nodes.listItem),
    splitListItem(nodes.taskItem, { checked: false }),
    createParagraphNear,
    liftEmptyBlock,
    splitBlock,
  ),
  "Shift-Enter": chainCommands(newlineInCode, lineBreak),
  Backspace: chainCommands(undoInputRule, leaveList, toText, baseKeymap.Backspace as Command),
  Tab: indentCode,
  "Shift-Tab": outdentCode,
};

/** Also iPads, which say they are a Mac. This is how ProseMirror tells. */
const isIPhone =
  typeof navigator !== "undefined" &&
  /Apple Computer/.test(navigator.vendor) &&
  (/Mobile\/\w+/.test(navigator.userAgent) || navigator.maxTouchPoints > 2);

const LATE = 250;

/**
 * On phones, ProseMirror leaves Enter to the browser, which keeps the keyboard in the right state, and then looks
 * for a new paragraph on the page. If there is none, iPhones get one 200 ms later. That goes wrong in two ways:
 *
 * - In code, on selected blocks and together with Shift, Enter does something else than start a paragraph.
 * - Safari ignores Enter after the first letter of a line, because the text node it wrote that letter to has been
 *   replaced. What is typed in those 200 ms would then end up on the line before.
 */
export const enterOnPhones = () => {
  /** An Enter on an iPhone that the browser has not acted on so far. */
  let waiting: KeyboardEvent | null = null;
  /** When Enter was last dealt with here, so that the one that follows on iPhones is not needed. */
  let doneAt = Number.NEGATIVE_INFINITY;
  let isPressing = false;
  const press = (view: EditorView, shiftKey: boolean) => {
    isPressing = true;
    const enter = new KeyboardEvent("keydown", { key: "Enter", keyCode: 13, shiftKey });
    const isHandled = view.someProp("handleKeyDown", (handle) => handle(view, enter));
    isPressing = false;
    return Boolean(isHandled);
  };
  /** Carries out an Enter that the browser ignored, before whatever comes next. */
  const catchUp = (view: EditorView, { timeStamp }: Event) => {
    const missed = waiting?.defaultPrevented ? null : waiting;
    waiting = null;
    if (!missed) return false;
    press(view, missed.shiftKey);
    doneAt = timeStamp;
    return true;
  };

  return new Plugin({
    props: {
      handleKeyDown(view, { key, isTrusted, timeStamp }) {
        // Only the Enter that ProseMirror makes up is of interest here.
        if (isPressing || isTrusted || key !== "Enter") return false;
        if (timeStamp - doneAt < LATE) return true;
        const withShift = waiting?.shiftKey;
        waiting = null;
        return withShift ? press(view, true) : false;
      },
      handleDOMEvents: {
        keydown(view, event) {
          if (!isIPhone || !view.editable) return false;
          catchUp(view, event);
          const { key, keyCode, isComposing, ctrlKey, altKey, metaKey } = event;
          if (key !== "Enter" || keyCode !== 13 || isComposing || ctrlKey || altKey || metaKey) return false;
          doneAt = Number.NEGATIVE_INFINITY;
          const { selection } = view.state;
          if (selection instanceof TextSelection && !selection.$from.parent.type.spec.code) {
            waiting = event;
            return false;
          }
          // Without Shift, which the keyboard also reports when it is about to write a capital.
          if (!press(view, false)) return false;
          event.preventDefault();
          return true;
        },
        beforeinput(view, event) {
          const { inputType, data, isComposing } = event;
          if (inputType === "insertParagraph" || inputType === "insertLineBreak") waiting = null;
          // Dictated words and suggestions come without a key. The browser would still put them on the old line.
          if (inputType === "insertText" && data && !isComposing && catchUp(view, event)) {
            const { from, to } = view.state.selection;
            const insert = () => view.state.tr.insertText(data, from, to).scrollIntoView();
            if (!view.someProp("handleTextInput", (handle) => handle(view, from, to, data, insert)))
              view.dispatch(insert());
            event.preventDefault();
            return true;
          }
          if (inputType !== "insertLineBreak" || isComposing || !press(view, true)) return false;
          if (isIPhone) doneAt = event.timeStamp;
          event.preventDefault();
          return true;
        },
      },
    },
  });
};
