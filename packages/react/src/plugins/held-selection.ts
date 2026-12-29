import { Plugin, PluginKey } from "prosemirror-state";
import { Decoration, DecorationSet, type EditorView } from "prosemirror-view";

const key = new PluginKey<boolean>("vatsHeldSelection");

/** Keeps the selected words marked while the focus is in a form about them. */
export const heldSelection = () =>
  new Plugin<boolean>({
    key,
    state: { init: () => false, apply: (tr, held) => tr.getMeta(key) ?? held },
    props: {
      decorations(state) {
        const { from, to, empty } = state.selection;
        if (!key.getState(state) || empty) return null;
        return DecorationSet.create(state.doc, [Decoration.inline(from, to, { class: "vats-held" })]);
      },
    },
  });

export const holdSelection = (view: EditorView, held: boolean) => {
  if (!view.isDestroyed && Boolean(key.getState(view.state)) !== held) view.dispatch(view.state.tr.setMeta(key, held));
};
