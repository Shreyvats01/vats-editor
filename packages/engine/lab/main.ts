import { Editor, type LinkedEditor, documentSchema } from "../src";
import { checks } from "./checks";
import { longText, shortText } from "./content";

const { nodes, marks } = documentSchema;

declare global {
  interface Window {
    lab: { editor: Editor; linked: LinkedEditor; load(content: unknown): void; restarts: string[]; keys: number[] };
  }
  /** The compiled Rust as base64, put in place by the build. Absent when it is in files of its own. */
  const WASM_BASE64: Record<string, string> | undefined;
}

const find = <T extends HTMLElement = HTMLElement>(selector: string) => document.querySelector(selector) as T;
const element = (tag: string, text: string, className = "") =>
  Object.assign(document.createElement(tag), { textContent: text, className });
const button = (label: string, action: () => void) => {
  const node = element("button", label) as HTMLButtonElement;
  node.type = "button";
  // Keeps the cursor in the text and the phone keyboard open.
  node.addEventListener("pointerdown", (event) => event.preventDefault());
  node.addEventListener("mousedown", (event) => event.preventDefault());
  node.addEventListener("click", action);
  return node;
};

const wasm = (name: string) =>
  typeof WASM_BASE64 === "undefined"
    ? new URL(name, document.baseURI)
    : Uint8Array.from(atob(WASM_BASE64[name] ?? ""), (char) => char.charCodeAt(0));

let editor: Editor;
const restarts: string[] = [];
/** Milliseconds from each key or input to the end of the work it caused. */
let keys: number[] = [];

const percentile = (values: number[], share: number) =>
  [...values].sort((a, b) => a - b)[Math.floor(values.length * share)] ?? 0;

const showStatus = () => {
  const { linked } = editor;
  const agrees = linked.inStep() ? "Page and engine agree" : "Page and engine differ";
  find("#status").textContent = restarts.length ? `${agrees}, after ${restarts.length} restarts` : agrees;
  find("#speed").textContent = keys.length
    ? `${keys.length} edits, typical ${percentile(keys, 0.5).toFixed(1)} ms, slowest 5% over ${percentile(keys, 0.95).toFixed(1)} ms`
    : "";
};

let statusTimer = 0;
const later = () => {
  clearTimeout(statusTimer);
  statusTimer = window.setTimeout(showStatus, 400);
};

const showButtons = () => {
  const { state } = editor.linked.view;
  const { $from, from, to, empty } = state.selection;
  const isBold = empty
    ? marks.bold.isInSet(state.storedMarks ?? $from.marks())
    : state.doc.rangeHasMark(from, to, marks.bold);
  tools.bold.setAttribute("aria-pressed", String(Boolean(isBold)));
  tools.heading.setAttribute("aria-pressed", String($from.parent.type.name === "heading"));
};

const load = (content: unknown) => {
  editor?.destroy();
  keys = [];
  let started = 0;
  editor = new Editor(find("#editor"), {
    content,
    wasm: wasm("vats_wasm_bg.wasm"),
    converter: () => wasm("vats_convert_wasm_bg.wasm"),
    onChange: () => {
      showButtons();
      later();
    },
    onRestart: (reason) => restarts.push(String(reason)),
    props: {
      attributes: { "aria-label": "Text to test with", role: "textbox", "aria-multiline": "true" },
      handleDOMEvents: {
        beforeinput: () => {
          started ||= performance.now();
          return false;
        },
        keydown: () => {
          started = performance.now();
          return false;
        },
        input: () => {
          // The view reads the page right after this event, so measure once that is done.
          setTimeout(() => {
            if (started) keys.push(performance.now() - started);
            started = 0;
          });
          return false;
        },
      },
    },
  });
  window.lab = { editor, linked: editor.linked, load, restarts, keys };
  editor.ready.then(showStatus, (error) => {
    find("#status").textContent = `The engine did not load: ${error}`;
  });
  showButtons();
};

const tools = {
  bold: button("Bold", () => editor.toggleMark(marks.bold)),
  heading: button("Heading", () => editor.turnInto(nodes.heading, { level: 1 })),
  text: button("Text", () => editor.turnInto(nodes.paragraph)),
  undo: button("Undo", () => editor.undo()),
  redo: button("Redo", () => editor.redo()),
};
find("#tools").append(...Object.values(tools));

const results: string[] = [];
const pages = { empty: undefined, text: shortText, long: longText(1000) };

const showCheck = (index: number) => {
  const panel = find("#check");
  const check = checks[index];
  if (!check) return showResults(panel);
  if (check.page) load(pages[check.page]);

  const answer = (result: string) => () => {
    showStatus();
    results.push(`${result}: ${check.title}. ${find("#status").textContent}. ${find("#speed").textContent}`.trim());
    showCheck(index + 1);
  };
  const steps = document.createElement("ol");
  steps.append(...check.steps.map((step) => element("li", step)));
  const answers = element("div", "", "answers");
  answers.append(button("It works", answer("Works")), button("Something is off", answer("PROBLEM")));
  panel.replaceChildren(
    element("p", `Check ${index + 1} of ${checks.length}`, "count"),
    element("h1", check.title),
    steps,
    element("p", check.expected, "expected"),
    answers,
  );
};

const showResults = (panel: HTMLElement) => {
  const report = [...results, ...restarts.map((reason) => `Restart: ${reason}`), navigator.userAgent].join("\n");
  const copy = button("Copy results", async () => {
    try {
      await navigator.clipboard.writeText(report);
      copy.textContent = "Copied";
    } catch {
      copy.textContent = "Select the text below to copy it";
    }
  });
  const answers = element("div", "", "answers");
  answers.append(copy);
  panel.replaceChildren(element("h1", "Done, thank you"), answers, element("pre", report));
};

showCheck(0);
