import { CONTINUES, alone } from "@vats-editor/engine";
import type { Node } from "prosemirror-model";
import type { EditorView, NodeView } from "prosemirror-view";
import { h } from "../dom";

const NARROWEST = 48;
const STEP = 16;

/** An image with its caption, and handles to resize it. */
export class ImageView implements NodeView {
  readonly dom = h("figure", { class: "vats-image" });
  readonly #picture = h("img", { draggable: "false" });
  readonly #broken = h("div", { class: "vats-image-broken" });
  readonly #frame = h("div", { class: "vats-image-frame" });
  readonly #slider = h("div", {
    class: "vats-image-handle",
    "data-side": "right",
    role: "slider",
    "aria-label": "Image width",
    "aria-valuemin": NARROWEST,
  });
  readonly #left = h("div", { class: "vats-image-handle", "data-side": "left", "aria-hidden": "true" });
  readonly #caption = h("input", {
    class: "vats-image-caption",
    type: "text",
    placeholder: "Write a caption",
    "aria-label": "Caption",
  });
  /** The page after the last letter of the caption, to undo a caption in one go. */
  #lastEdit: Node | null = null;

  #node: Node;
  readonly #view: EditorView;
  readonly #getPos: () => number | undefined;

  constructor(node: Node, view: EditorView, getPos: () => number | undefined) {
    this.#node = node;
    this.#view = view;
    this.#getPos = getPos;
    this.#frame.append(this.#picture, this.#broken, this.#left, this.#slider);
    this.dom.append(this.#frame, this.#caption);

    this.#picture.addEventListener("error", () => this.dom.classList.add("vats-image-missing"));
    this.#picture.addEventListener("load", () => {
      this.dom.classList.remove("vats-image-missing");
      this.#describeWidth();
    });
    for (const handle of [this.#left, this.#slider])
      handle.addEventListener("pointerdown", (event) => this.#resize(event, handle === this.#left ? -1 : 1));
    this.#slider.addEventListener("keydown", (event) => this.#resizeByKey(event));
    this.#caption.addEventListener("input", () => this.#writeCaption());
    this.#caption.addEventListener("keydown", (event) => this.#leaveCaption(event));
    this.#show();
  }

  #show() {
    const { id, src, alt, title, width, height, align, caption } = this.#node.attrs;
    if (id) this.dom.dataset.id = id;
    this.dom.dataset.align = align ?? "";
    if (this.#picture.getAttribute("src") !== (src ?? "")) this.#picture.src = src ?? "";
    this.#picture.alt = alt ?? "";
    this.#picture.title = title ?? "";
    this.#broken.textContent = alt ? `This image cannot be shown: ${alt}` : "This image cannot be shown";
    this.#frame.style.width = typeof width === "number" ? `${width}px` : (width ?? "");
    // Older pages have both sizes. The image keeps its shape when it does not fit.
    this.#picture.style.aspectRatio = Number(width) && Number(height) ? `${width} / ${height}` : "";
    if (this.#caption.value !== (caption ?? "") && !this.#isWriting) this.#caption.value = caption ?? "";
    this.dom.classList.toggle("vats-has-caption", Boolean(caption));
    const { editable } = this.#view;
    this.#caption.readOnly = !editable;
    this.#caption.tabIndex = editable ? 0 : -1;
    this.#slider.tabIndex = editable ? 0 : -1;
    this.#describeWidth();
  }

  get #isWriting() {
    return document.activeElement === this.#caption;
  }
  get #widest() {
    return this.dom.clientWidth || 720;
  }
  #describeWidth() {
    const width = Math.round(this.#frame.clientWidth || Number(this.#node.attrs.width) || 0);
    this.#slider.setAttribute("aria-valuemax", String(this.#widest));
    this.#slider.setAttribute("aria-valuenow", String(width));
    this.#slider.setAttribute("aria-valuetext", `${width} pixels`);
  }

  #set(attrs: Record<string, unknown>, continues = false) {
    const pos = this.#getPos();
    if (pos === undefined || !this.#view.editable) return;
    const { tr } = this.#view.state;
    for (const [name, value] of Object.entries(attrs)) tr.setNodeAttribute(pos, name, value);
    this.#view.dispatch(continues ? tr.setMeta(CONTINUES, true) : alone(tr));
  }

  #resize(event: PointerEvent, side: 1 | -1) {
    if (event.button !== 0 || !this.#view.editable) return;
    event.preventDefault();
    event.stopPropagation();
    const handle = event.currentTarget as HTMLElement;
    const start = this.#frame.clientWidth;
    // A centered image grows on both sides.
    const pace = this.#node.attrs.align === "center" ? 2 : 1;
    let width = start;
    const move = ({ clientX }: PointerEvent) => {
      width = Math.round(Math.min(this.#widest, Math.max(NARROWEST, start + (clientX - event.clientX) * side * pace)));
      this.#frame.style.width = `${width}px`;
      this.#describeWidth();
    };
    const end = (last: Event) => {
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("pointerup", end);
      handle.removeEventListener("pointercancel", end);
      this.dom.classList.remove("vats-resizing");
      if (last.type === "pointerup" && width !== start) this.#set({ width, height: null });
      else this.#show();
    };
    handle.setPointerCapture(event.pointerId);
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", end);
    handle.addEventListener("pointercancel", end);
    this.dom.classList.add("vats-resizing");
  }

  #resizeByKey(event: KeyboardEvent) {
    const by = { ArrowRight: STEP, ArrowUp: STEP, ArrowLeft: -STEP, ArrowDown: -STEP }[event.key];
    if (!by) return;
    event.preventDefault();
    const width = Math.min(this.#widest, Math.max(NARROWEST, Math.round(this.#frame.clientWidth) + by));
    this.#set({ width, height: null });
  }

  #writeCaption() {
    const continues = this.#lastEdit === this.#view.state.doc;
    this.#set({ caption: this.#caption.value || null }, continues);
    this.#lastEdit = this.#view.state.doc;
  }

  #leaveCaption(event: KeyboardEvent) {
    if (event.isComposing || !["Enter", "Escape"].includes(event.key)) return;
    event.preventDefault();
    this.#view.focus();
  }

  /** Shows the caption and puts the cursor into it. */
  editCaption() {
    this.dom.classList.add("vats-has-caption");
    this.#caption.focus();
  }

  update(node: Node) {
    if (node.type !== this.#node.type) return false;
    this.#node = node;
    this.#show();
    return true;
  }

  stopEvent(event: Event) {
    return event.target === this.#caption || event.target === this.#slider || event.target === this.#left;
  }

  ignoreMutation() {
    return true;
  }
}

/** Finds the view again from what is on the page. */
const views = new WeakMap<HTMLElement, ImageView>();
export const imageView = (node: Node, view: EditorView, getPos: () => number | undefined) => {
  const made = new ImageView(node, view, getPos);
  views.set(made.dom, made);
  return made;
};
export const imageViewOf = (dom: globalThis.Node | null) => views.get(dom as HTMLElement);
