import { alone, documentSchema } from "@vats-editor/engine";
import type { Node } from "prosemirror-model";
import { type EditorState, Plugin, PluginKey, type Transaction } from "prosemirror-state";
import { Decoration, DecorationSet, type EditorView } from "prosemirror-view";
import { h, pageButton } from "../dom";

const { image } = documentSchema.nodes;

export interface UploadHelpers {
  /** Between 0 and 1. */
  onProgress(share: number): void;
  /** Aborted when the reader removes the image before it has arrived. */
  signal: AbortSignal;
}
/** Stores a file and answers with its address. */
export type Upload = (file: File, helpers: UploadHelpers) => Promise<string>;

/** Keeps the image inside the document. Fine for a few small ones, and needs no server. */
export const asDataUrl: Upload = (file) =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });

interface Waiting {
  id: number;
  pos: number;
  /** The id of the image that this one takes the place of. */
  replaces?: string;
}
type Change = { add: Waiting[] } | { remove: number };

interface Task {
  file: File;
  element: HTMLElement;
  controller: AbortController;
  release: () => void;
}

const key = new PluginKey<Waiting[]>("vatsUploads");

/** Where an image can go without cutting a line in two, unless the cursor is in the middle of it. */
const placeFor = (doc: Node, pos: number) => {
  const $pos = doc.resolve(pos);
  if (!$pos.parent.isTextblock) return pos;
  const outer = $pos.node(-1);
  const index = $pos.index(-1);
  // An empty line stays below the image, with the cursor still in it.
  if ($pos.parentOffset === 0 && outer.canReplaceWith(index, index, image)) return $pos.before();
  if ($pos.parentOffset === $pos.parent.content.size && outer.canReplaceWith(index + 1, index + 1, image))
    return $pos.after();
  return pos;
};

const isImage = (file: File) => file.type.startsWith("image/");
/** Some systems offer the same picture in several formats. */
export const imagesIn = (data: DataTransfer | null) => Array.from(data?.files ?? []).filter(isImage);

/** Shows images while they are on their way, and puts them into the document once they have arrived. */
export class Uploads {
  readonly plugin: Plugin<Waiting[]>;
  readonly #tasks = new Map<number, Task>();
  #view: EditorView | null = null;
  #nextId = 1;

  constructor(
    readonly upload: () => Upload,
    readonly onError: (error: unknown, file: File) => void,
  ) {
    const { apply, decorations } = this;
    this.plugin = new Plugin<Waiting[]>({
      key,
      state: { init: () => [], apply },
      view: (view) => {
        this.#view = view;
        return { destroy: () => this.#stop() };
      },
      props: {
        decorations,
        handlePaste: (view, event) => {
          const files = imagesIn(event.clipboardData);
          if (!files.length || !this.#isOnlyImage(event.clipboardData)) return false;
          if (view.state.selection.$from.parent.type.spec.code) return false;
          if (!view.state.selection.empty) view.dispatch(view.state.tr.deleteSelection());
          this.add(files, view.state.selection.from);
          return true;
        },
        handleDrop: (view, event, _slice, moved) => {
          const files = moved ? [] : imagesIn(event.dataTransfer);
          const pos = view.posAtCoords({ left: event.clientX, top: event.clientY })?.pos;
          if (!files.length || pos === undefined) return false;
          event.preventDefault();
          this.add(files, pos);
          return true;
        },
      },
    });
  }

  get busy() {
    return this.#tasks.size > 0;
  }

  add(files: File[], at: number) {
    if (!this.#view) return;
    // Settled now, so that each image still finds its place between the others when it arrives.
    const pos = placeFor(this.#view.state.doc, at);
    const waiting = files.map((file) => {
      const id = this.#nextId++;
      this.#tasks.set(id, this.#task(id, file));
      return { id, pos };
    });
    this.#change({ add: waiting });
    for (const { id } of waiting) this.#start(id);
  }

  /** The image at this position stays until the new one has arrived, and passes on its caption, width and so on. */
  replace(file: File, at: number) {
    const old = this.#view?.state.doc.nodeAt(at);
    if (old?.type !== image) return;
    const id = this.#nextId++;
    this.#tasks.set(id, this.#task(id, file));
    this.#change({ add: [{ id, pos: at + old.nodeSize, replaces: old.attrs.id }] });
    this.#start(id);
  }

  /** Words copied from Word or a table come with a picture of themselves. The words matter then. */
  #isOnlyImage(data: DataTransfer | null) {
    const html = data?.getData("text/html");
    if (!html) return !data?.getData("text/plain");
    const { body } = new DOMParser().parseFromString(html, "text/html");
    return !body.textContent?.trim() && body.querySelectorAll("img").length === 1;
  }

  #task(id: number, file: File): Task {
    const preview = URL.createObjectURL(file);
    const picture = h("img", { src: preview, alt: "" });
    const bar = h("div", { class: "vats-upload-bar", role: "progressbar", "aria-label": `Uploading ${file.name}` });
    const element = h(
      "div",
      { class: "vats-upload", contenteditable: "false", "data-state": "uploading" },
      picture,
      bar,
      h(
        "div",
        { class: "vats-upload-failed", role: "alert" },
        h("span", {}, `Could not upload ${file.name}`),
        pageButton("Try again", () => this.#start(id)),
        pageButton("Remove", () => this.#remove(id)),
      ),
    );
    return { file, element, controller: new AbortController(), release: () => URL.revokeObjectURL(preview) };
  }

  async #start(id: number) {
    const task = this.#tasks.get(id);
    if (!task) return;
    const { element, file } = task;
    task.controller = new AbortController();
    const { signal } = task.controller;
    const show = (state: string, share = 0) => {
      element.dataset.state = state;
      element.style.setProperty("--share", String(share));
      const bar = element.querySelector(".vats-upload-bar");
      bar?.setAttribute("aria-valuenow", String(Math.round(share * 100)));
    };
    show("uploading");
    try {
      const src = await this.upload()(file, { signal, onProgress: (share) => show("uploading", share) });
      // Loaded beforehand, so that the preview is not followed by an empty place.
      await new Promise((resolve) => Object.assign(new Image(), { onload: resolve, onerror: resolve, src }));
      if (!signal.aborted) this.#insert(id, src);
    } catch (error) {
      if (signal.aborted) return;
      show("failed");
      this.onError(error, file);
    }
  }

  #insert(id: number, src: string) {
    const view = this.#view;
    const waiting = view && key.getState(view.state)?.find((item) => item.id === id);
    if (!waiting) return;
    const { tr } = view.state;
    const old = waiting.replaces ? this.#find(tr.doc, waiting.replaces) : -1;
    if (old >= 0) tr.setNodeAttribute(old, "src", src);
    else {
      const place = placeFor(tr.doc, waiting.pos);
      tr.replaceWith(place, place, image.create({ src }));
    }
    view.dispatch(alone(tr.setMeta(key, { remove: id } satisfies Change)));
    this.#forget(id);
  }

  #find(doc: Node, id: string) {
    let found = -1;
    doc.descendants((node, pos) => {
      if (node.type === image && node.attrs.id === id) found = pos;
      return found < 0;
    });
    return found;
  }

  #remove(id: number) {
    this.#tasks.get(id)?.controller.abort();
    this.#change({ remove: id });
    this.#forget(id);
    this.#view?.focus();
  }

  #forget(id: number) {
    this.#tasks.get(id)?.release();
    this.#tasks.delete(id);
  }

  #change(change: Change) {
    const view = this.#view;
    if (view && !view.isDestroyed) view.dispatch(view.state.tr.setMeta(key, change));
  }

  #stop() {
    for (const [id, { controller }] of this.#tasks) {
      controller.abort();
      this.#forget(id);
    }
    this.#view = null;
  }

  apply = (tr: Transaction, waiting: Waiting[]): Waiting[] => {
    const change: Change | undefined = tr.getMeta(key);
    if (!change && !(tr.docChanged && waiting.length)) return waiting;
    const removed = change && "remove" in change ? waiting.findIndex(({ id }) => id === change.remove) : -1;
    // Images added together share one position. Those before the one that arrives stay before it.
    const moved = waiting.map((item, index) => ({ ...item, pos: tr.mapping.map(item.pos, index < removed ? -1 : 1) }));
    if (removed >= 0) moved.splice(removed, 1);
    return change && "add" in change ? [...moved, ...change.add] : moved;
  };

  decorations = (state: EditorState) => {
    const waiting = key.getState(state) ?? [];
    if (!waiting.length) return null;
    return DecorationSet.create(
      state.doc,
      waiting.flatMap(({ id, pos }, index) => {
        const element = this.#tasks.get(id)?.element;
        return element
          ? Decoration.widget(pos, element, {
              key: `upload-${id}`,
              side: index + 1,
              ignoreSelection: true,
              stopEvent: () => true,
            })
          : [];
      }),
    );
  };
}

export const chooseImages = (then: (files: File[]) => void, multiple = true) => {
  const input = h("input", { type: "file", accept: "image/*", multiple, hidden: true });
  input.addEventListener("cancel", () => input.remove());
  input.addEventListener("change", () => {
    input.remove();
    const files = Array.from(input.files ?? []);
    if (files.length) then(files);
  });
  // Safari on iPhones may not report the files of a field outside of the page.
  document.body.append(input);
  input.click();
};
