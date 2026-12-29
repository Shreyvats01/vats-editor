import { chainCommands, toggleMark } from "prosemirror-commands";
import { keymap } from "prosemirror-keymap";
import { type MarkType, type NodeType, Slice } from "prosemirror-model";
import { type Command, EditorState, type Plugin } from "prosemirror-state";
import type { EditorView } from "prosemirror-view";
import { blockIds, isItem, withBlockIds } from "./block-ids";
import {
  BlockSelection,
  blockSelection,
  editBlock,
  extendBlocks,
  selectBlocks,
  selectNextBlock,
} from "./block-selection";
import { withColorNames } from "./colors";
import { type Converter, type Format, loadConverter } from "./convert";
import { type DocumentSchema, documentSchema } from "./document-schema";
import { type BlockCommand, LinkedEditor, type LinkedEditorOptions, alone } from "./linked-editor";
import { insert, pasting } from "./paste";
import { Search, searchHighlights } from "./search";
import { enterOnPhones, typingKeys, typingRules } from "./typing";

const { nodes, marks }: DocumentSchema = documentSchema;

export interface EditorOptions extends Omit<LinkedEditorOptions, "state"> {
  /** A saved document, of this version or of version 1. */
  content?: unknown;
  /**
   * Where the converter for Markdown and HTML comes from. It is asked for when somebody first uses the
   * editor. Without it, pasted pages come out less tidy.
   */
  converter?: () => LinkedEditorOptions["wasm"];
  /** These come before the plugins of the editor itself. */
  plugins?: Plugin[];
}

/** Whether Tab has a use here. Otherwise it goes to the next control on the page, as usual. */
const canNest = ({ selection }: EditorState) => {
  if (selection instanceof BlockSelection) return true;
  const { $from } = selection;
  for (let depth = $from.depth - 1; depth > 0; depth--) if (isItem($from.node(depth))) return true;
  return Boolean($from.depth && $from.doc.resolve($from.before()).nodeBefore?.type.isInGroup("list"));
};
const canUnnest = ({ selection }: EditorState) =>
  selection instanceof BlockSelection ? selection.$from.depth > 0 : selection.$from.depth > 1;

const isMac = typeof navigator !== "undefined" && /Mac|iP(hone|[oa]d)/.test(navigator.platform);

/** A complete editor without any buttons: the blocks, what they do while typing, and the keys. */
export class Editor {
  readonly linked: LinkedEditor;
  readonly search: Search;
  readonly #convert: () => Promise<Converter>;

  constructor(place: HTMLElement, { content, plugins = [], converter, ...options }: EditorOptions) {
    this.#convert = async () => {
      if (!converter) throw new Error("This editor was made without a converter");
      return loadConverter(converter);
    };
    const doc = content ? documentSchema.nodeFromJSON(content) : nodes.doc.createAndFill();
    const state = EditorState.create({
      doc: doc ? withBlockIds(withColorNames(doc)) : undefined,
      schema: documentSchema,
      plugins: [
        enterOnPhones(),
        ...plugins,
        pasting(this.#convert),
        typingRules(),
        keymap(this.#keys()),
        keymap(typingKeys),
        blockSelection(),
        searchHighlights(),
        blockIds(),
      ],
    });
    this.linked = new LinkedEditor(place, {
      ...options,
      state,
      onChange: (state) => {
        this.search.refresh();
        options.onChange?.(state);
      },
      props: {
        ...options.props,
        handleDOMEvents: {
          ...options.props?.handleDOMEvents,
          beforeinput: (view, event) =>
            this.#input(view, event) || options.props?.handleDOMEvents?.beforeinput?.call(undefined, view, event),
          click: (view, event) => this.#tick(view, event),
        },
      },
    });
    this.search = new Search(this.linked);
  }

  get view() {
    return this.linked.view;
  }
  get ready() {
    return this.linked.ready;
  }

  /** What phones, and menus such as Edit, send in place of a key. */
  #input(view: EditorView, event: InputEvent) {
    const { inputType } = event;
    const onBlocks = view.state.selection instanceof BlockSelection;
    if (inputType === "historyUndo") this.undo();
    else if (inputType === "historyRedo") this.redo();
    else if (onBlocks && inputType.startsWith("delete")) this.editBlocks("delete");
    else if (onBlocks && inputType === "insertParagraph") editBlock(view.state, view.dispatch);
    else if (!onBlocks) return false;
    event.preventDefault();
    return true;
  }

  /** The checkbox of a task. */
  #tick(view: EditorView, event: Event) {
    const box = event.target;
    if (!(box instanceof HTMLInputElement) || box.type !== "checkbox") return false;
    if (!view.editable) {
      event.preventDefault();
      return true;
    }
    // The browser ticks the box as well. Preventing that would put the old tick back after this.
    const $inside = view.state.doc.resolve(view.posAtDOM(box, 0));
    for (let depth = $inside.depth; depth > 0; depth--) {
      if ($inside.node(depth).type !== nodes.taskItem) continue;
      const { checked } = $inside.node(depth).attrs;
      view.dispatch(alone(view.state.tr.setNodeAttribute($inside.before(depth), "checked", !checked)));
      return true;
    }
    return false;
  }

  #keys() {
    const run =
      (action: () => void, applies: (state: EditorState) => boolean = () => true): Command =>
      (state, dispatch) => {
        if (!applies(state)) return false;
        if (dispatch) action();
        return true;
      };
    const onBlocks = ({ selection }: EditorState) => selection instanceof BlockSelection;
    const block = (command: BlockCommand, applies?: (state: EditorState) => boolean) =>
      run(() => this.editBlocks(command), applies);
    const mark = (type: MarkType) => run(() => this.toggleMark(type));
    const turn = (type: NodeType, attrs?: Record<string, unknown>) => run(() => this.turnInto(type, attrs));
    const code = (command: Command | undefined) => command ?? (() => false);
    const keys: Record<string, Command> = {
      "Mod-b": mark(marks.bold),
      "Mod-i": mark(marks.italic),
      "Mod-u": mark(marks.underline),
      "Mod-e": mark(marks.code),
      "Mod-Shift-s": mark(marks.strike),
      "Mod-Shift-h": mark(marks.highlight),
      "Mod-z": run(() => this.undo()),
      "Mod-Shift-z": run(() => this.redo()),
      "Mod-Alt-0": turn(nodes.paragraph),
      "Mod-Alt-1": turn(nodes.heading, { level: 1 }),
      "Mod-Alt-2": turn(nodes.heading, { level: 2 }),
      "Mod-Alt-3": turn(nodes.heading, { level: 3 }),
      "Mod-Alt-c": turn(nodes.codeBlock),
      "Mod-Shift-7": turn(nodes.orderedList),
      "Mod-Shift-8": turn(nodes.bulletList),
      "Mod-Shift-9": turn(nodes.taskList),
      "Mod-Shift-b": turn(nodes.blockquote),
      "Mod-d": block("duplicate"),
      "Mod-Shift-ArrowUp": block("moveUp"),
      "Mod-Shift-ArrowDown": block("moveDown"),
      Tab: chainCommands(code(typingKeys.Tab), block("nest", canNest)),
      "Shift-Tab": chainCommands(code(typingKeys["Shift-Tab"]), block("unnest", canUnnest)),
      Escape: selectBlocks,
      Enter: editBlock,
      ArrowUp: selectNextBlock(-1),
      ArrowDown: selectNextBlock(1),
      "Shift-ArrowUp": extendBlocks(-1),
      "Shift-ArrowDown": extendBlocks(1),
      Backspace: block("delete", onBlocks),
      Delete: block("delete", onBlocks),
    };
    // On a Mac, this combination opens the browser's history.
    if (!isMac) keys["Mod-y"] = run(() => this.redo());
    return keys;
  }

  toggleMark(type: MarkType, attrs: Record<string, unknown> | null = null) {
    const { state, dispatch } = this.view;
    // With nothing selected, a mark only applies to what is typed next, which is up to the page.
    if (state.selection.empty) toggleMark(type, attrs)(state, dispatch);
    else this.linked.toggleMark(type.create(attrs));
  }

  /** The page as Markdown or HTML. To save it, use the document itself, which keeps everything. */
  async export(format: Format) {
    const converter = await this.#convert();
    return converter.write(this.view.state.doc, format);
  }
  /** Replaces the page. Undo brings the old one back. */
  async import(text: string, format: Format) {
    const doc = (await this.#convert()).read(text, format);
    const { state } = this.view;
    this.view.dispatch(alone(state.tr.replaceWith(0, state.doc.content.size, withBlockIds(doc).content)));
  }
  /** Puts something in place of the selection, the same way as when it is pasted. */
  async insert(text: string, format: Format) {
    const doc = (await this.#convert()).read(text, format);
    insert(this.view, this.view.state, Slice.maxOpen(doc.content));
  }

  editBlocks(command: BlockCommand) {
    this.linked.editBlocks(command);
  }
  moveBlocks(target: number) {
    this.linked.moveBlocks(target);
  }
  turnInto(type: NodeType, attrs?: Record<string, unknown>) {
    this.linked.turnInto(type, attrs);
  }
  undo() {
    this.linked.undo();
  }
  redo() {
    this.linked.redo();
  }
  destroy() {
    this.linked.destroy();
  }
}
