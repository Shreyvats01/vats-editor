import type { Page } from "./storage";

type Json = { type: string; text?: string; attrs?: object; marks?: object[]; content?: Json[] };

const text = (words: string, ...marks: (string | { type: string; attrs?: object })[]): Json => ({
  type: "text",
  text: words,
  ...(marks.length && { marks: marks.map((mark) => (typeof mark === "string" ? { type: mark } : mark)) }),
});
const content = (parts: (string | Json)[]) => parts.map((part) => (typeof part === "string" ? text(part) : part));
const p = (...parts: (string | Json)[]): Json => ({ type: "paragraph", content: content(parts) });
const h2 = (words: string): Json => ({ type: "heading", attrs: { level: 2 }, content: [text(words)] });
const task = (checked: boolean, ...parts: (string | Json)[]): Json => ({
  type: "taskItem",
  attrs: { checked },
  content: [p(...parts)],
});
const item = (words: string, ...inside: Json[]): Json => ({ type: "listItem", content: [p(words), ...inside] });
const key = (name: string) => text(name, "code");

const hills = `<svg xmlns="http://www.w3.org/2000/svg" width="1440" height="600" viewBox="0 0 720 300"><path fill="#f3d9b1" d="M0 0h720v300H0z"/><circle cx="532" cy="112" r="44" fill="#e2703a"/><path fill="#8fb39a" d="M0 190c90-60 170-70 260-20s150 30 240-14 160-40 220-6v150H0z"/><path fill="#4d8068" d="M0 236c110-52 190-30 290 4s210 2 290-26 100-20 140-8v94H0z"/><path fill="#1f4d3d" d="M0 276c130-36 250-22 360-4s250-10 360-34v62H0z"/></svg>`;

/** What somebody sees first. It is made of the things it talks about. */
export const samplePage: Page = {
  title: "Start here",
  content: {
    type: "doc",
    content: [
      p("This page is yours to change. It is saved in this browser while you write."),
      h2("Five things to try"),
      {
        type: "taskList",
        content: [
          task(true, "Open this page"),
          task(false, "Type ", key("/"), " on an empty line, and pick a block"),
          task(false, "Select a few words, and make them ", text("bold", "bold"), " or ", {
            ...text("green", { type: "highlight", attrs: { color: "green" } }),
          }),
          task(false, "Drag this line somewhere else with the handle beside it"),
          task(false, "Press ", key("Esc"), ", then ", key("Shift"), " and ", key("↓"), " to select whole blocks"),
        ],
      },
      h2("What a page can hold"),
      {
        type: "bulletList",
        content: [
          item("Lists inside of lists", {
            type: "bulletList",
            content: [item("Tab moves a line in, Shift and Tab move it out")],
          }),
          item("Pages from Word, Google Docs and Notion, pasted as clean blocks"),
          item("Links, videos, posts, equations and code"),
        ],
      },
      { type: "blockquote", content: [p("Type a greater-than sign and a space to quote somebody.")] },
      {
        type: "codeBlock",
        attrs: { language: "javascript" },
        content: [
          text(
            'const greet = (name) => `Hello, ${name}!`;\n\n// Pick another language above.\nconsole.log(greet("world"));',
          ),
        ],
      },
      p(
        "Equations sit between words, such as ",
        { type: "math", attrs: { latex: "e^{i\\pi} + 1 = 0" } },
        ". Click one to change it.",
      ),
      {
        type: "image",
        attrs: {
          src: `data:image/svg+xml,${encodeURIComponent(hills)}`,
          alt: "Three rows of green hills below a low orange sun",
          caption: "Click an image to resize it, align it or describe it",
        },
      },
      p(
        "The code is on ",
        text("GitHub", { type: "link", attrs: { href: "https://github.com/Shreyvats01/vats-editor" } }),
        ".",
      ),
    ],
  },
};
