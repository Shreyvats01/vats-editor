import type { Editor } from "@vats-editor/engine";
import type { EditorState } from "prosemirror-state";
import { type ReactNode, createContext, useCallback, useContext, useEffect, useRef, useSyncExternalStore } from "react";
import type { LinkRange } from "./plugins/links";
import type { Uploads } from "./plugins/uploads";
import type { Anchor } from "./ui/popup";

/** The one form or menu that is open. Opening another closes it. */
export type Overlay =
  | { kind: "link"; range: LinkRange | null }
  | { kind: "equation"; pos: number | null }
  | { kind: "embed"; type: "youtube" | "twitter" }
  | { kind: "alt"; pos: number }
  | { kind: "block"; anchor: Anchor }
  | { kind: "find"; replace: boolean };

/** Everything the menus share. It stays the same object while the editor lives. */
export class EditorContext {
  overlay: Overlay | null = null;
  readonly #listeners = new Set<() => void>();

  constructor(
    readonly editor: Editor,
    readonly uploads: Uploads,
    /** The element around the page, its title and its menus. */
    readonly root: HTMLElement,
  ) {}

  get view() {
    return this.editor.view;
  }

  subscribe = (listener: () => void) => {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  };
  changed() {
    for (const listener of this.#listeners) listener();
  }

  open(overlay: Overlay) {
    this.overlay = overlay;
    this.changed();
  }
  /** Closes what is open, and lets people go on typing where they were. */
  close({ focus = true } = {}) {
    if (!this.overlay) return;
    this.overlay = null;
    this.changed();
    if (focus) this.view.focus();
  }
}

const Context = createContext<EditorContext | null>(null);

export const EditorProvider = ({ value, children }: { value: EditorContext; children: ReactNode }) => (
  <Context.Provider value={value}>{children}</Context.Provider>
);

export const useVats = (): EditorContext => {
  const context = useContext(Context);
  if (!context) throw new Error("This belongs inside of a VatsEditor");
  return context;
};

const sameValues = (a: unknown, b: unknown) => {
  if (Object.is(a, b)) return true;
  if (typeof a !== "object" || typeof b !== "object" || !a || !b) return false;
  const [left, right] = [Object.entries(a), Object.entries(b)];
  return left.length === right.length && left.every(([key, value]) => Object.is(value, (b as never)[key]));
};

/** Reads something from the editor. The component only draws again once the answer is another one. */
export const useEditorState = <Value,>(read: (state: EditorState, context: EditorContext) => Value): Value => {
  const context = useVats();
  const last = useRef<{ value: Value } | null>(null);
  const reader = useRef(read);
  reader.current = read;
  const snapshot = useCallback(() => {
    const value = reader.current(context.view.state, context);
    if (!last.current || !sameValues(last.current.value, value)) last.current = { value };
    return last.current.value;
  }, [context]);
  return useSyncExternalStore(context.subscribe, snapshot, snapshot);
};

/** Runs after every change of the document, without drawing anything again. Typing in a long page has to stay cheap. */
export const useDocumentChange = (run: () => void) => {
  const context = useVats();
  const latest = useRef(run);
  latest.current = run;
  useEffect(() => {
    let { doc } = context.view.state;
    return context.subscribe(() => {
      if (context.view.state.doc === doc) return;
      doc = context.view.state.doc;
      latest.current();
    });
  }, [context]);
};

export const useOverlay = () => useEditorState((_, { overlay }) => overlay);
