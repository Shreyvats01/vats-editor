import { type Node, Slice } from "prosemirror-model";
import { type EditorState, Plugin, PluginKey, type SelectionBookmark, TextSelection } from "prosemirror-state";
import { dropPoint } from "prosemirror-transform";
import type { EditorView } from "prosemirror-view";
import type { Converter, Format } from "./convert";
import { documentSchema } from "./document-schema";

const { nodes } = documentSchema;

/** Something that only Markdown would say. Other text keeps its lines as they are. */
const MARKDOWN = [
  /^ {0,3}#{1,6} \S/m,
  /^ {0,3}(```|~~~)/m,
  /^ {0,3}> \S/m,
  /^\s*[-*+] \S.*(\n\s*)+[-*+] \S/m,
  /^\s*\d{1,3}[.)] \S.*(\n\s*)+\d{1,3}[.)] \S/m,
  /^\s*[-*+] \[[ xX]\] \S/m,
  /^\|?.*\|.*\n\|?[ :|-]*---[ :|-]*$/m,
  /\*\*\S(.*\S)?\*\*/,
  /~~\S(.*\S)?~~/,
  /`[^`\n]+`/,
  /!?\[[^\]\n]*\]\([^)\s]+\)/,
];
const isMarkdown = (text: string) => MARKDOWN.some((sign) => sign.test(text));

/** Visual Studio Code says which language it copied. */
const codeFrom = (data: DataTransfer): Node | string | null => {
  const about = data.getData("vscode-editor-data");
  const text = data.getData("text/plain").replace(/\r\n?/g, "\n");
  if (!about || !text) return null;
  let language: string | null = null;
  try {
    language = JSON.parse(about).mode ?? null;
  } catch {}
  if (language === "markdown") return null;
  // A single line is more often a name to mention than a program.
  if (!text.includes("\n")) return text;
  const code = nodes.codeBlock.create({ language }, documentSchema.text(text.replace(/\n$/, "") || " "));
  return nodes.doc.create(null, code);
};

type Incoming = { format: Format; text: string } | { doc: Node } | { plain: string };

/** What to make of the clipboard, or nothing if the view knows best. */
const incoming = (data: DataTransfer, plainly: boolean): Incoming | null => {
  const html = data.getData("text/html");
  // Copied from an editor like this one, with everything the schema knows.
  if (plainly || /\sdata-pm-slice=/.test(html)) return null;
  const code = codeFrom(data);
  if (code) return typeof code === "string" ? { plain: code } : { doc: code };
  if (html) return { format: "html", text: html };
  const text = data.getData("text/plain");
  return isMarkdown(text) ? { format: "markdown", text } : null;
};

/** Where to paste once the converter has loaded. Moves along with what is typed in the meantime. */
const place = new PluginKey<Map<object, SelectionBookmark>>("vatsPaste");

export const insert = (view: EditorView, state: EditorState, slice: Slice, event: "paste" | "drop" = "paste") => {
  const { tr } = state;
  // A picture or divider alone would otherwise replace the line it is put in.
  const only = slice.openStart === 0 && slice.openEnd === 0 && slice.content.childCount === 1;
  const node = only ? slice.content.firstChild : null;
  if (node) tr.replaceSelectionWith(node, false);
  else tr.replaceSelection(slice);
  view.dispatch(tr.scrollIntoView().setMeta("paste", true).setMeta("uiEvent", event));
};

/** Pastes and drops from other programs go through the converter, which knows how those write. */
export const pasting = (load: () => Promise<Converter>) => {
  let ready: Converter | null = null;
  const prepare = () =>
    load().then((converter) => {
      ready = converter;
      return converter;
    });

  const receive = (view: EditorView, input: Incoming, fallback: Slice, event: "paste" | "drop") => {
    if ("plain" in input) {
      view.dispatch(view.state.tr.insertText(input.plain).scrollIntoView().setMeta("paste", true));
      return;
    }
    const sliceFrom = (converter: Converter) => {
      const doc = "doc" in input ? input.doc : converter.read(input.text, input.format);
      return Slice.maxOpen(doc.content);
    };
    if (ready) return insert(view, view.state, sliceFrom(ready), event);

    const id = {};
    const send = (value: SelectionBookmark | null) => view.dispatch(view.state.tr.setMeta(place, { id, value }));
    send(view.state.selection.getBookmark());
    const finish = (slice: Slice) => {
      if (view.isDestroyed) return;
      const bookmark = place.getState(view.state)?.get(id);
      send(null);
      if (!bookmark) return;
      const { state } = view;
      const there = state.apply(state.tr.setSelection(bookmark.resolve(state.doc)));
      insert(view, there, slice, event);
    };
    // Without the converter, what the view made of it is better than nothing.
    prepare().then(
      (converter) => finish(sliceFrom(converter)),
      () => finish(fallback),
    );
  };

  return new Plugin<Map<object, SelectionBookmark>>({
    key: place,
    state: {
      init: () => new Map(),
      apply(tr, waiting) {
        const change: { id: object; value: SelectionBookmark | null } | undefined = tr.getMeta(place);
        if (!change && !(tr.docChanged && waiting.size)) return waiting;
        const next = new Map([...waiting].map(([id, bookmark]) => [id, bookmark.map(tr.mapping)]));
        if (change?.value) next.set(change.id, change.value);
        else if (change) next.delete(change.id);
        return next;
      },
    },
    props: {
      handleDOMEvents: {
        // By the time somebody pastes, the converter is there.
        focus: () => {
          if (!ready) prepare().catch(() => {});
          return false;
        },
      },
      handlePaste(view, event, slice, forcedPlain) {
        const data = event.clipboardData;
        if (!data || view.state.selection.$from.parent.type.spec.code) return false;
        const input = incoming(data, forcedPlain);
        if (!input) return false;
        receive(view, input, slice, "paste");
        return true;
      },
      handleDrop(view, event, slice, moved) {
        const data = event.dataTransfer;
        const input = data && !moved && !view.dragging ? incoming(data, false) : null;
        const pos = view.posAtCoords({ left: event.clientX, top: event.clientY })?.pos;
        if (!input || pos === undefined) return false;
        const { doc, tr } = view.state;
        const point = dropPoint(doc, pos, slice) ?? pos;
        view.dispatch(tr.setSelection(TextSelection.near(doc.resolve(point))));
        receive(view, input, slice, "drop");
        view.focus();
        return true;
      },
    },
  });
};
