import type { Node } from "prosemirror-model";
import { Plugin, PluginKey, TextSelection } from "prosemirror-state";
import { Decoration, DecorationSet } from "prosemirror-view";
import type { LinkedEditor, SearchOptions } from "./linked-editor";

export interface SearchState extends SearchOptions {
  text: string;
  matches: readonly { from: number; to: number }[];
  /** Which match is current. -1 if there is none. */
  current: number;
}

const NOTHING: SearchState = { text: "", matches: [], current: -1 };
const key = new PluginKey<SearchState & { highlights: DecorationSet }>("search");

const highlight = (doc: Node, { matches, current }: SearchState) =>
  DecorationSet.create(
    doc,
    matches.map(({ from, to }, i) =>
      Decoration.inline(from, to, { class: i === current ? "vats-match vats-match-current" : "vats-match" }),
    ),
  );

/** Marks matches with the class `vats-match`, and the current one also with `vats-match-current`. */
export const searchHighlights = () =>
  new Plugin({
    key,
    state: {
      init: () => ({ ...NOTHING, highlights: DecorationSet.empty }),
      apply(tr, value) {
        const next: SearchState | undefined = tr.getMeta(key);
        if (next) return { ...next, highlights: highlight(tr.doc, next) };
        // The matches themselves are looked up again right after this.
        return tr.docChanged ? { ...value, highlights: value.highlights.map(tr.mapping, tr.doc) } : value;
      },
    },
    props: { decorations: (state) => key.getState(state)?.highlights },
  });

/** Find and replace. The matches keep up with what is typed. */
export class Search {
  #linked: LinkedEditor;
  /** The document that the matches belong to. */
  #searched: Node | null = null;

  constructor(linked: LinkedEditor) {
    this.#linked = linked;
    linked.ready.then(
      () => {
        // Whatever was asked before the engine had loaded found nothing.
        this.#searched = null;
        if (!linked.view.isDestroyed) this.refresh();
      },
      () => {},
    );
  }

  get state(): SearchState {
    return key.getState(this.#linked.view.state) ?? NOTHING;
  }

  /** Marks every match, and scrolls to the first one after the cursor. */
  find(text: string, options: SearchOptions = {}) {
    const { matches, current } = this.#show({ text, ...options });
    if (current >= 0) this.#select(matches[current]);
  }

  next() {
    this.#move(1);
  }

  previous() {
    this.#move(-1);
  }

  /** Replaces the current match and goes to the next one. */
  replace(replacement: string) {
    const { matches, current } = this.state;
    const match = matches[current];
    const { view } = this.#linked;
    if (!match || !view.editable) return;
    const tr = replacement
      ? view.state.tr.insertText(replacement, match.from, match.to)
      : view.state.tr.delete(match.from, match.to);
    view.dispatch(tr.setSelection(TextSelection.create(tr.doc, match.from + replacement.length)));
    const { state } = this;
    this.#select(state.matches[state.current]);
  }

  /** Replaces every match at once, which undo also takes back at once. */
  replaceAll(replacement: string) {
    const { text, matchCase, wholeWord, matches } = this.state;
    if (matches.length && this.#linked.view.editable)
      this.#linked.replaceAll(text, replacement, { matchCase, wholeWord });
  }

  clear() {
    this.#show({ text: "" });
  }

  /** Looks again if the document has changed. */
  refresh() {
    const { text, matchCase, wholeWord } = this.state;
    if (text && this.#searched !== this.#linked.view.state.doc) this.#show({ text, matchCase, wholeWord });
  }

  #show(search: SearchOptions & { text: string }, wanted?: number): SearchState {
    const { view } = this.#linked;
    const { doc, selection, tr } = view.state;
    // Set before the page changes, because that change asks for a refresh as well.
    this.#searched = doc;
    const matches = wanted === undefined ? this.#linked.find(search.text, search) : this.state.matches;
    const after = matches.findIndex(({ to }) => to > selection.from);
    const current = wanted ?? (after < 0 && matches.length ? 0 : after);
    const next: SearchState = { ...search, matches, current };
    view.dispatch(tr.setMeta(key, next));
    return next;
  }

  #move(by: 1 | -1) {
    const { matches, current, ...search } = this.state;
    if (!matches.length) return;
    const next = (current + by + matches.length) % matches.length;
    this.#show(search, next);
    this.#select(matches[next]);
  }

  #select(match: { from: number; to: number } | undefined) {
    if (!match) return;
    const { view } = this.#linked;
    const { tr } = view.state;
    view.dispatch(tr.setSelection(TextSelection.create(tr.doc, match.from, match.to)).scrollIntoView());
    // ProseMirror only scrolls while the page has the focus, and people search from a field next to it.
    if (!view.hasFocus()) view.dom.querySelector(".vats-match-current")?.scrollIntoView({ block: "nearest" });
  }
}
