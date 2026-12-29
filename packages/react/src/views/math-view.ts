import type { Node } from "prosemirror-model";
import type { NodeView } from "prosemirror-view";
import { h } from "../dom";

let loading: Promise<typeof import("katex")> | null = null;

/** Draws an equation. Until the library for it has loaded, and if the equation has a mistake, its source shows. */
export const drawMath = async (place: HTMLElement, latex: string) => {
  place.dataset.latex = latex;
  if (!place.childNodes.length) place.textContent = latex || "New equation";
  loading ??= import("katex");
  let error = "";
  try {
    const { default: katex } = await loading;
    if (place.dataset.latex !== latex) return "";
    if (latex.trim()) katex.render(latex, place, { throwOnError: true, trust: false, strict: false, maxExpand: 200 });
    else place.textContent = "New equation";
  } catch (reason) {
    if (!(reason instanceof Error) || reason.name !== "ParseError") loading = null;
    else error = reason.message.replace(/^KaTeX parse error: /, "").replace(/ at position.*$/s, "");
    if (place.dataset.latex === latex) place.textContent = latex;
  }
  place.classList.toggle("vats-math-error", Boolean(error));
  return error;
};

export class MathView implements NodeView {
  readonly dom = h("span", { class: "vats-math", "data-type": "math" });
  #latex = "";

  constructor(node: Node) {
    this.update(node);
  }

  update(node: Node) {
    if (node.type.name !== "math") return false;
    const latex = String(node.attrs.latex ?? "");
    if (latex !== this.#latex || !this.dom.childNodes.length) {
      this.#latex = latex;
      drawMath(this.dom, latex);
    }
    return true;
  }

  ignoreMutation() {
    return true;
  }
}
