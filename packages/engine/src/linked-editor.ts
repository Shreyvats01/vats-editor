import type { Mark, Node, NodeType } from "prosemirror-model";
import type { EditorState, Transaction } from "prosemirror-state";
import { Step } from "prosemirror-transform";
import { type DirectEditorProps, EditorView } from "prosemirror-view";
import init, { Engine, type InitInput, __wbg_reset_state } from "../wasm/vats_wasm.js";
import { selectionAt } from "./block-selection";
import { schemaToJson } from "./schema";

interface Edit {
  steps: string;
  anchor: number;
  head: number;
  time: number;
  /** Follows from a change the engine made itself, and is undone along with it. */
  joins: boolean;
  /** Undone on its own, also when it follows other edits closely. */
  alone: boolean;
}

export type BlockCommand = "moveUp" | "moveDown" | "duplicate" | "delete" | "nest" | "unnest";

export interface SearchOptions {
  matchCase?: boolean;
  /** Skips matches that are only part of a word. */
  wholeWord?: boolean;
}

export interface LinkedEditorOptions {
  state: EditorState;
  /** Where the compiled engine comes from. It loads while the editor is already usable. */
  wasm: InitInput | Promise<InitInput>;
  props?: Omit<DirectEditorProps, "state" | "dispatchTransaction">;
  onChange?: (state: EditorState) => void;
  /** The engine could not follow an edit and started over from the page. The text is safe, undo is not. */
  onRestart?: (reason: unknown) => void;
}

const FROM_ENGINE = "fromEngine";
/** Marks a transaction that continues the one before it, so that undo takes both back together. */
export const CONTINUES = "continues";
const ALONE = "alone";
/** Makes undo take this transaction back on its own, also right after other edits. For buttons and menus. */
export const alone = (tr: Transaction) => tr.setMeta(ALONE, true);

/** Rust text cannot hold half an emoji. The replacement has the same length, so positions still agree. */
const encode = (value: unknown) =>
  JSON.stringify(value, (_, part) => (typeof part === "string" ? (part.toWellFormed?.() ?? part) : part));

const send = (engine: Engine, edit: Edit) => {
  if (edit.joins) engine.amend(edit.steps);
  else engine.apply(edit.steps, edit.anchor, edit.head, edit.time, edit.alone);
};

/**
 * A ProseMirror view whose document is mirrored in the Rust engine.
 *
 * Typing changes the page first and is then reported to the engine. Commands and undo go the other way:
 * the engine works out the steps, and the page applies them.
 */
export class LinkedEditor {
  readonly view: EditorView;
  /** Settles once the engine has loaded and caught up. */
  readonly ready: Promise<void>;

  #engine: Engine | null = null;
  #loaded = false;
  /** Edits made while the engine was still loading. */
  #waiting: Edit[] = [];
  #composition: { id: number; time: number } | null = null;
  #options: LinkedEditorOptions;
  #destroyed = false;

  constructor(place: HTMLElement, options: LinkedEditorOptions) {
    this.#options = options;
    this.view = new EditorView(place, {
      ...options.props,
      state: options.state,
      dispatchTransaction: (tr) => this.#dispatch(tr),
    });
    this.ready = this.#load(options.state.doc);
  }

  async #load(doc: Node) {
    await init({ module_or_path: await this.#options.wasm });
    if (this.#destroyed) return;
    this.#loaded = true;
    try {
      const engine = this.#create(doc);
      this.#engine = engine;
      for (const edit of this.#waiting) send(engine, edit);
      this.#check();
    } catch (error) {
      this.#restart(error);
    }
    this.#waiting = [];
  }

  #create(doc: Node) {
    return new Engine(schemaToJson(this.view.state.schema), encode(doc));
  }

  #dispatch(tr: Transaction) {
    const { selection } = this.view.state;
    const { state, transactions } = this.view.state.applyTransaction(tr);
    this.view.updateState(state);

    const joins = Boolean(tr.getMeta(FROM_ENGINE) || tr.getMeta(CONTINUES));
    const steps = transactions.filter((tr) => !tr.getMeta(FROM_ENGINE)).flatMap((tr) => tr.steps);
    if (steps.length) {
      const { anchor, head } = selection;
      this.#report({
        steps: encode(steps),
        anchor,
        head,
        time: this.#timeOf(tr),
        joins,
        alone: Boolean(tr.getMeta(ALONE)),
      });
    }
    this.#options.onChange?.(state);
  }

  /** Everything typed in one go with an input method counts as one moment, so undo takes it back together. */
  #timeOf(tr: Transaction) {
    const id: number | undefined = tr.getMeta("composition");
    if (id === undefined) this.#composition = null;
    else if (this.#composition?.id !== id) this.#composition = { id, time: tr.time };
    return this.#composition?.time ?? tr.time;
  }

  #report(edit: Edit) {
    if (!this.#loaded) {
      this.#waiting.push(edit);
      return;
    }
    try {
      if (this.#engine) send(this.#engine, edit);
      this.#check();
    } catch (error) {
      this.#restart(error);
    }
  }

  #check() {
    if (this.#engine?.size !== this.view.state.doc.content.size) throw new Error("The engine lost track of the page");
  }

  /** The page is what the reader sees, so it wins every disagreement. */
  #restart(reason: unknown) {
    const { doc } = this.view.state;
    this.#engine = null;
    try {
      this.#engine = this.#create(doc);
    } catch {
      // After a crash the memory of the engine is unusable, so it needs a new one.
      __wbg_reset_state();
      try {
        this.#engine = this.#create(doc);
      } catch {
        // The engine cannot hold this document. The next edit tries again.
      }
    }
    this.#options.onRestart?.(reason);
  }

  #run(command: (engine: Engine, anchor: number, head: number) => string | undefined) {
    if (!this.#loaded) {
      const later = () => this.#destroyed || this.#run(command);
      this.ready.then(later, () => {});
      return;
    }
    if (!this.#engine) return;
    const { anchor, head } = this.view.state.selection;
    try {
      const change = command(this.#engine, anchor, head);
      if (!change) return;
      this.#dispatch(this.#transaction(JSON.parse(change)));
      this.#check();
    } catch (error) {
      this.#restart(error);
    }
  }

  #transaction({ steps, selection }: { steps: unknown[]; selection?: { anchor: number; head: number } }) {
    const { schema, tr } = this.view.state;
    for (const step of steps) tr.step(Step.fromJSON(schema, step));
    if (selection) tr.setSelection(selectionAt(tr.doc, selection.anchor, selection.head));
    return tr.setMeta(FROM_ENGINE, true).scrollIntoView();
  }

  toggleMark(mark: Mark) {
    this.#run((engine, anchor, head) => engine.toggleMark(anchor, head, encode(mark), Date.now()));
  }

  setBlockType(type: NodeType, attrs: Record<string, unknown> | null = null) {
    this.#run((engine, anchor, head) => engine.setBlockType(anchor, head, type.name, encode(attrs), Date.now()));
  }

  /** Changes the blocks that the selection touches as a whole. */
  editBlocks(command: BlockCommand) {
    this.#run((engine, anchor, head) => engine.editBlocks(anchor, head, command, Date.now()));
  }

  /** Moves the blocks that the selection touches to a position between other blocks. */
  moveBlocks(target: number) {
    this.#run((engine, anchor, head) => engine.moveBlocks(anchor, head, target, Date.now()));
  }

  /** Turns the blocks that the selection touches into another type of text, a list or a quote. */
  turnInto(type: NodeType, attrs: Record<string, unknown> = {}) {
    this.#run((engine, anchor, head) => engine.turnInto(anchor, head, type.name, encode(attrs), Date.now()));
  }

  /** Where a text is on the page. Finds nothing until the engine has loaded. */
  find(text: string, { matchCase = false, wholeWord = false }: SearchOptions = {}): { from: number; to: number }[] {
    const ends = this.#engine?.find(text.toWellFormed?.() ?? text, matchCase, wholeWord) ?? new Uint32Array();
    return Array.from({ length: ends.length / 2 }, (_, i) => ({ from: ends[2 * i] ?? 0, to: ends[2 * i + 1] ?? 0 }));
  }

  replaceAll(text: string, replacement: string, { matchCase = false, wholeWord = false }: SearchOptions = {}) {
    this.#run((engine, anchor, head) =>
      engine.replaceAll(text, matchCase, wholeWord, replacement, anchor, head, Date.now()),
    );
  }

  undo() {
    this.#run((engine, anchor, head) => engine.undo(anchor, head));
  }

  redo() {
    this.#run((engine, anchor, head) => engine.redo(anchor, head));
  }

  /** Compares the whole document with the engine's copy. Meant for tests and development. */
  inStep(): boolean {
    if (!this.#engine) return false;
    return this.view.state.schema.nodeFromJSON(JSON.parse(this.#engine.docJson())).eq(this.view.state.doc);
  }

  destroy() {
    this.#destroyed = true;
    this.view.destroy();
    this.#engine?.free();
    this.#engine = null;
  }
}
