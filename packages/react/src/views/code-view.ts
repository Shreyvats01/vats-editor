import { alone } from "@vats-editor/engine";
import type { Node } from "prosemirror-model";
import type { EditorView, NodeView } from "prosemirror-view";
import { h, pageButton } from "../dom";
import { formatJson } from "../format-json";

const LANGUAGES: Record<string, string> = {
  bash: "Bash",
  c: "C",
  cpp: "C++",
  csharp: "C#",
  css: "CSS",
  diff: "Diff",
  go: "Go",
  graphql: "GraphQL",
  xml: "HTML",
  java: "Java",
  javascript: "JavaScript",
  json: "JSON",
  kotlin: "Kotlin",
  less: "Less",
  lua: "Lua",
  makefile: "Makefile",
  markdown: "Markdown",
  objectivec: "Objective-C",
  perl: "Perl",
  php: "PHP",
  python: "Python",
  r: "R",
  ruby: "Ruby",
  rust: "Rust",
  scss: "SCSS",
  shell: "Shell session",
  sql: "SQL",
  swift: "Swift",
  typescript: "TypeScript",
  vbnet: "Visual Basic",
  wasm: "WebAssembly",
  yaml: "YAML",
};
const ALIASES: Record<string, string> = {
  html: "xml",
  js: "javascript",
  jsx: "javascript",
  ts: "typescript",
  tsx: "typescript",
  py: "python",
  rb: "ruby",
  rs: "rust",
  sh: "bash",
  yml: "yaml",
  md: "markdown",
  "c++": "cpp",
  "c#": "csharp",
  cs: "csharp",
  kt: "kotlin",
};

/** Code with its language, and buttons to copy and tidy it. */
export class CodeView implements NodeView {
  readonly dom: HTMLElement;
  readonly contentDOM: HTMLElement;
  readonly #language = h("select", { "aria-label": "Language" });
  readonly #format = pageButton("Format", () => this.#tidy(), { "aria-label": "Format code" });
  readonly #lines = h("div", { class: "vats-code-lines", "aria-hidden": "true", contenteditable: "false" });
  readonly #numbers = pageButton("Numbers", () => this.#set("showLineNumbers", !this.#node.attrs.showLineNumbers), {
    "aria-label": "Line numbers",
  });
  readonly #copy = pageButton("Copy", () => this.#copyCode(), { "aria-label": "Copy code" });

  #node: Node;
  readonly #view: EditorView;
  readonly #getPos: () => number | undefined;

  constructor(node: Node, view: EditorView, getPos: () => number | undefined) {
    this.#node = node;
    this.#view = view;
    this.#getPos = getPos;
    this.contentDOM = h("code", { spellcheck: "false" });
    this.dom = h(
      "div",
      { class: "vats-code" },
      h(
        "div",
        { class: "vats-code-bar", contenteditable: "false" },
        this.#language,
        this.#numbers,
        this.#format,
        this.#copy,
      ),
      h("div", { class: "vats-code-body" }, this.#lines, h("pre", {}, this.contentDOM)),
    );
    this.#language.addEventListener("change", () => this.#set("language", this.#language.value || null));
    this.#show();
  }

  #show() {
    const { id, language, showLineNumbers } = this.#node.attrs;
    if (id) this.dom.dataset.id = id;
    const known = language ? (ALIASES[language] ?? language) : "";
    if (!this.#language.options.length || this.#language.value !== known) {
      const names = { "": "Plain text", ...LANGUAGES, ...(known && !LANGUAGES[known] ? { [known]: language } : {}) };
      this.#language.replaceChildren(
        ...Object.entries(names).map(([value, name]) => h("option", { value, selected: value === known }, name)),
      );
      this.#language.value = known;
    }
    const { editable } = this.#view;
    this.#language.disabled = !editable;
    this.#format.hidden = known !== "json" || !editable;
    this.#numbers.hidden = !editable;
    this.#numbers.setAttribute("aria-pressed", String(Boolean(showLineNumbers)));
    this.#lines.hidden = !showLineNumbers;
    if (showLineNumbers) {
      const count = this.#node.textContent.split("\n").length;
      this.#lines.textContent = Array.from({ length: count }, (_, i) => i + 1).join("\n");
    }
  }

  #set(name: string, value: unknown) {
    const pos = this.#getPos();
    if (pos === undefined || !this.#view.editable) return;
    this.#view.dispatch(alone(this.#view.state.tr.setNodeAttribute(pos, name, value)));
    this.#view.focus();
  }

  #tidy() {
    const pos = this.#getPos();
    const code = this.#node.textContent;
    const tidy = formatJson(code);
    if (pos === undefined || tidy === code) return;
    const { state } = this.#view;
    const { size } = this.#node.content;
    this.#view.dispatch(alone(state.tr.replaceWith(pos + 1, pos + 1 + size, state.schema.text(tidy))));
    this.#view.focus();
  }

  async #copyCode() {
    let done = "Copied";
    try {
      await navigator.clipboard.writeText(this.#node.textContent);
    } catch {
      done = "Not allowed";
    }
    this.#copy.textContent = done;
    setTimeout(() => {
      this.#copy.textContent = "Copy";
    }, 1500);
  }

  update(node: Node) {
    if (node.type !== this.#node.type) return false;
    this.#node = node;
    this.#show();
    return true;
  }

  stopEvent(event: Event) {
    return event.target instanceof Element && Boolean(event.target.closest(".vats-code-bar"));
  }

  ignoreMutation(mutation: { type: string; target: globalThis.Node }) {
    return mutation.type !== "selection" && !this.contentDOM.contains(mutation.target);
  }
}
