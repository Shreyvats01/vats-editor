import type { Node } from "prosemirror-model";
import type { NodeView } from "prosemirror-view";
import { h } from "../dom";

/** A task whose checkbox is named after it, so that a screen reader says what is ticked. */
export class TaskView implements NodeView {
  readonly dom = h("li", { "data-type": "taskItem" });
  readonly contentDOM = h("div");
  readonly #box = h("input", { type: "checkbox", contenteditable: "false" });

  constructor(node: Node) {
    this.dom.append(this.#box, this.contentDOM);
    this.#show(node);
  }

  #show(node: Node) {
    const { id, checked } = node.attrs;
    if (id) this.dom.dataset.id = id;
    this.dom.dataset.checked = String(checked);
    this.#box.checked = checked;
    this.#box.setAttribute("aria-label", node.firstChild?.textContent || "Empty task");
  }

  update(node: Node) {
    if (node.type.name !== "taskItem") return false;
    this.#show(node);
    return true;
  }

  ignoreMutation(mutation: { type: string; target: globalThis.Node }) {
    return mutation.type !== "selection" && !this.contentDOM.contains(mutation.target);
  }
}
