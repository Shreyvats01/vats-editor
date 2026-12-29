// The smallest useful editor on the Rust engine: typing, bold, headings and undo.
import { baseKeymap, chainCommands, newlineInCode, toggleMark } from "prosemirror-commands";
import { inputRules, textblockTypeInputRule, undoInputRule } from "prosemirror-inputrules";
import { keymap } from "prosemirror-keymap";
import { Schema } from "prosemirror-model";
import { type Command, EditorState } from "prosemirror-state";
import { LinkedEditor, type LinkedEditorOptions } from "../src";

/** Uses the names of version 1, so that its documents open here. */
export const schema = new Schema({
  nodes: {
    doc: { content: "block+" },
    paragraph: { group: "block", content: "inline*", parseDOM: [{ tag: "p" }], toDOM: () => ["p", 0] },
    heading: {
      group: "block",
      content: "inline*",
      defining: true,
      attrs: { level: { default: 1 } },
      parseDOM: [1, 2, 3].map((level) => ({ tag: `h${level}`, attrs: { level } })),
      toDOM: (node) => [`h${node.attrs.level}`, 0],
    },
    codeBlock: {
      group: "block",
      content: "text*",
      marks: "",
      code: true,
      defining: true,
      parseDOM: [{ tag: "pre", preserveWhitespace: "full" }],
      toDOM: () => ["pre", ["code", 0]],
    },
    text: { group: "inline" },
    hardBreak: {
      group: "inline",
      inline: true,
      selectable: false,
      linebreakReplacement: true,
      parseDOM: [{ tag: "br" }],
      toDOM: () => ["br"],
    },
  },
  marks: {
    bold: {
      parseDOM: [{ tag: "strong" }, { tag: "b" }, { style: "font-weight=bold" }],
      toDOM: () => ["strong", 0],
    },
  },
});

const { heading, paragraph, hardBreak } = schema.nodes;
const { bold } = schema.marks;

export interface LabEditor {
  linked: LinkedEditor;
  toggleBold(): void;
  setHeading(level: number): void;
  setParagraph(): void;
}

export const createEditor = (
  place: HTMLElement,
  { content, ...options }: Omit<LinkedEditorOptions, "state"> & { content?: unknown },
): LabEditor => {
  const toggleBold = () => {
    const { state, dispatch } = linked.view;
    // With nothing selected, bold only applies to what is typed next, which is up to the page.
    if (state.selection.empty) toggleMark(bold)(state, dispatch);
    else linked.toggleMark(bold.create());
  };
  const setHeading = (level: number) => linked.setBlockType(heading, { level });
  const setParagraph = () => linked.setBlockType(paragraph);

  const run =
    (action: () => void): Command =>
    (_state, dispatch) => {
      if (dispatch) action();
      return true;
    };
  const lineBreak: Command = (state, dispatch) => {
    dispatch?.(state.tr.replaceSelectionWith(hardBreak.create()).scrollIntoView());
    return true;
  };
  const undo = run(() => linked.undo());
  const redo = run(() => linked.redo());

  const state = EditorState.create({
    schema,
    doc: content ? schema.nodeFromJSON(content) : undefined,
    plugins: [
      inputRules({
        rules: [textblockTypeInputRule(/^(#{1,3})\s$/, heading, (match) => ({ level: match[1]?.length }))],
      }),
      keymap({
        "Mod-b": run(toggleBold),
        "Mod-z": undo,
        "Shift-Mod-z": redo,
        "Mod-y": redo,
        "Mod-Alt-0": run(setParagraph),
        "Mod-Alt-1": run(() => setHeading(1)),
        "Mod-Alt-2": run(() => setHeading(2)),
        "Mod-Alt-3": run(() => setHeading(3)),
        "Shift-Enter": chainCommands(newlineInCode, lineBreak),
        Backspace: undoInputRule,
      }),
      keymap(baseKeymap),
    ],
  });

  const linked = new LinkedEditor(place, {
    ...options,
    state,
    props: {
      ...options.props,
      handleDOMEvents: {
        ...options.props?.handleDOMEvents,
        // Phones ask for undo this way, for example when shaken, and so does the Edit menu.
        beforeinput: (_view, event) => {
          if (event.inputType !== "historyUndo" && event.inputType !== "historyRedo") return false;
          event.preventDefault();
          if (event.inputType === "historyUndo") linked.undo();
          else linked.redo();
          return true;
        },
      },
    },
  });
  return { linked, toggleBold, setHeading, setParagraph };
};
