import { type Attrs, type MarkSpec, type Node, type NodeSpec, Schema } from "prosemirror-model";

/**
 * The blocks and marks of a Vats Editor document. Names and attributes are those of version 1, so its
 * documents open unchanged.
 *
 * A type with an `id` attribute is a block: something a reader can select, move or link to. Lists have
 * none, because their items are the blocks.
 */

const id = { id: { default: null } };

const element = (dom: string | globalThis.Node) => dom as HTMLElement;
const idOf = (dom: string | globalThis.Node) => ({ id: element(dom).getAttribute("data-id") });
const numberOr = (value: string | null, fallback: number | null) => {
  const number = Number.parseInt(value ?? "", 10);
  return Number.isNaN(number) ? fallback : number;
};
/** Leaves out attributes without a value. */
const attributes = (attrs: Record<string, unknown>) =>
  Object.fromEntries(Object.entries(attrs).filter(([, value]) => value != null && value !== false)) as Record<
    string,
    string
  >;
const withId = (node: Node, attrs: Record<string, unknown> = {}) => attributes({ "data-id": node.attrs.id, ...attrs });

const ALIGNMENTS = ["left", "center", "right"];
const alignOf = (value: string | null) => (value && ALIGNMENTS.includes(value) ? value : null);

/** Sizes are numbers of pixels, or text such as "50%". */
const sizeOf = (dom: string | globalThis.Node, name: string) => {
  const value = element(dom).getAttribute(name);
  return value && /^\d+$/.test(value) ? Number(value) : value;
};

const imageOf = (image: Element) => ({
  src: image.getAttribute("src"),
  alt: image.getAttribute("alt"),
  title: image.getAttribute("title"),
  width: sizeOf(image, "width"),
  height: sizeOf(image, "height"),
});

const nodes = {
  paragraph: {
    group: "block",
    content: "inline*",
    attrs: id,
    parseDOM: [{ tag: "p", getAttrs: idOf }],
    toDOM: (node) => ["p", withId(node), 0],
  },
  blockquote: {
    group: "block",
    content: "block+",
    defining: true,
    attrs: id,
    parseDOM: [{ tag: "blockquote", getAttrs: idOf }],
    toDOM: (node) => ["blockquote", withId(node), 0],
  },
  bulletList: {
    group: "block list",
    content: "listItem+",
    attrs: { tight: { default: true } },
    parseDOM: [{ tag: "ul", getAttrs: (dom) => ({ tight: dom.getAttribute("data-tight") !== "false" }) }],
    toDOM: (node) => ["ul", attributes({ "data-tight": String(node.attrs.tight) }), 0],
  },
  doc: { content: "block+" },
  hardBreak: {
    group: "inline",
    inline: true,
    selectable: false,
    linebreakReplacement: true,
    parseDOM: [{ tag: "br" }],
    toDOM: () => ["br"],
  },
  heading: {
    group: "block",
    content: "inline*",
    defining: true,
    attrs: { ...id, level: { default: 1 } },
    parseDOM: [1, 2, 3, 4, 5, 6].map((level) => ({
      tag: `h${level}`,
      getAttrs: (dom) => ({ ...idOf(dom), level }),
    })),
    toDOM: (node) => [`h${node.attrs.level}`, withId(node), 0],
  },
  listItem: {
    content: "paragraph block*",
    defining: true,
    attrs: id,
    parseDOM: [{ tag: "li", getAttrs: idOf }],
    toDOM: (node) => ["li", withId(node), 0],
  },
  orderedList: {
    group: "block list",
    content: "listItem+",
    attrs: { tight: { default: true }, start: { default: 1 }, type: { default: null } },
    parseDOM: [
      {
        tag: "ol",
        getAttrs: (dom) => ({
          tight: dom.getAttribute("data-tight") !== "false",
          start: numberOr(dom.getAttribute("start"), 1),
          type: dom.getAttribute("type"),
        }),
      },
    ],
    toDOM: ({ attrs }) => [
      "ol",
      attributes({
        "data-tight": String(attrs.tight),
        start: attrs.start === 1 ? null : attrs.start,
        type: attrs.type,
      }),
      0,
    ],
  },
  text: { group: "inline" },
  image: {
    group: "block",
    draggable: true,
    attrs: {
      ...id,
      src: { default: null },
      alt: { default: null },
      title: { default: null },
      width: { default: null },
      height: { default: null },
      caption: { default: null },
      align: { default: null },
    },
    parseDOM: [
      {
        tag: "figure",
        getAttrs: (dom) => {
          const image = dom.querySelector("img[src]");
          return image
            ? {
                ...imageOf(image),
                ...idOf(dom),
                caption: dom.querySelector("figcaption")?.textContent || null,
                align: alignOf(dom.getAttribute("data-align")),
              }
            : false;
        },
      },
      { tag: "img[src]", getAttrs: (dom) => ({ ...imageOf(dom), ...idOf(dom) }) },
    ],
    toDOM: (node) => {
      const { id: _, caption, align, ...attrs } = node.attrs;
      if (!caption && !align) return ["img", withId(node, attrs)];
      const image = ["img", attributes(attrs)] as const;
      const figure = attributes({ "data-id": node.attrs.id, "data-align": alignOf(align) });
      return caption ? ["figure", figure, image, ["figcaption", caption]] : ["figure", figure, image];
    },
  },
  taskList: {
    group: "block list",
    content: "taskItem+",
    parseDOM: [{ tag: 'ul[data-type="taskList"]', priority: 60 }],
    toDOM: () => ["ul", { "data-type": "taskList" }, 0],
  },
  taskItem: {
    content: "paragraph block*",
    defining: true,
    attrs: { ...id, checked: { default: false } },
    parseDOM: [
      {
        tag: 'li[data-type="taskItem"]',
        priority: 60,
        getAttrs: (dom) => ({ ...idOf(dom), checked: dom.getAttribute("data-checked") === "true" }),
      },
    ],
    toDOM: (node) => [
      "li",
      withId(node, { "data-type": "taskItem", "data-checked": String(node.attrs.checked) }),
      ["input", attributes({ type: "checkbox", contenteditable: "false", checked: node.attrs.checked ? "" : null })],
      ["div", 0],
    ],
  },
  horizontalRule: {
    group: "block",
    attrs: id,
    parseDOM: [{ tag: "hr", getAttrs: idOf }],
    toDOM: (node) => ["hr", withId(node)],
  },
  codeBlock: {
    group: "block",
    content: "text*",
    marks: "",
    code: true,
    defining: true,
    attrs: { ...id, language: { default: null }, theme: { default: null }, showLineNumbers: { default: false } },
    parseDOM: [
      {
        tag: "pre",
        preserveWhitespace: "full",
        getAttrs: (dom) => ({
          ...idOf(dom),
          language: /language-(\S+)/.exec(dom.querySelector("code")?.className ?? "")?.[1] ?? null,
          theme: dom.getAttribute("data-theme"),
          showLineNumbers: dom.hasAttribute("data-line-numbers"),
        }),
      },
    ],
    toDOM: (node) => [
      "pre",
      withId(node, {
        "data-theme": node.attrs.theme,
        "data-line-numbers": node.attrs.showLineNumbers ? "" : null,
      }),
      ["code", attributes({ class: node.attrs.language && `language-${node.attrs.language}` }), 0],
    ],
  },
  youtube: {
    group: "block",
    draggable: true,
    attrs: {
      ...id,
      src: { default: null },
      start: { default: 0 },
      width: { default: 640 },
      height: { default: 480 },
    },
    parseDOM: [
      {
        tag: "div[data-youtube-video]",
        getAttrs: (dom) => ({
          ...idOf(dom),
          src: dom.getAttribute("data-src"),
          start: numberOr(dom.getAttribute("data-start"), 0),
          width: numberOr(dom.getAttribute("data-width"), 640),
          height: numberOr(dom.getAttribute("data-height"), 480),
        }),
      },
    ],
    // The player itself is drawn by the interface, so that opening a page contacts no other site.
    toDOM: (node) => {
      const { src, start, width, height } = node.attrs;
      return [
        "div",
        withId(node, {
          "data-youtube-video": "",
          "data-src": src,
          "data-start": start,
          "data-width": width,
          "data-height": height,
        }),
        src ?? "",
      ];
    },
  },
  twitter: {
    group: "block",
    draggable: true,
    attrs: { ...id, src: { default: null } },
    parseDOM: [{ tag: "div[data-twitter]", getAttrs: (dom) => ({ ...idOf(dom), src: dom.getAttribute("data-src") }) }],
    toDOM: (node) => ["div", withId(node, { "data-twitter": "", "data-src": node.attrs.src }), node.attrs.src ?? ""],
  },
  math: {
    group: "inline",
    inline: true,
    atom: true,
    marks: "",
    attrs: { latex: { default: "" } },
    parseDOM: [{ tag: 'span[data-type="math"]', getAttrs: (dom) => ({ latex: dom.getAttribute("data-latex") ?? "" }) }],
    toDOM: ({ attrs }) => ["span", { "data-type": "math", "data-latex": attrs.latex }, attrs.latex],
  },
} satisfies Record<string, NodeSpec>;

/** Nothing but a color may end up in a style, where a document could otherwise load files or cover the page. */
const colorOf = (value: unknown) =>
  typeof value === "string" && /^[\w#(),.%/ -]+$/.test(value) && !/url\(/i.test(value) ? value : null;

const marks = {
  link: {
    inclusive: false,
    attrs: { href: { default: null }, title: { default: null } },
    parseDOM: [
      {
        tag: "a[href]",
        getAttrs: (dom) => {
          const href = safeUrl(dom.getAttribute("href"));
          return href ? { href, title: dom.getAttribute("title") } : false;
        },
      },
    ],
    toDOM: ({ attrs }) => [
      "a",
      attributes({ href: safeUrl(attrs.href), title: attrs.title, rel: "noopener noreferrer nofollow" }),
      0,
    ],
  },
  textStyle: {
    attrs: { color: { default: null } },
    parseDOM: [{ style: "color", getAttrs: (value) => (colorOf(value) ? { color: value } : false) }],
    // The attribute lets the interface choose shades that can be read in light and dark.
    toDOM: ({ attrs }) => [
      "span",
      attributes({ "data-text-color": attrs.color, style: colorOf(attrs.color) && `color: ${attrs.color}` }),
      0,
    ],
  },
  bold: {
    parseDOM: [
      { tag: "strong" },
      // Google Docs wraps everything in a <b> that is not bold.
      { tag: "b", getAttrs: (dom) => (dom.style.fontWeight === "normal" ? false : null) },
      { style: "font-weight", getAttrs: (value) => (/^(bold(er)?|[6-9]\d{2})$/.test(value) ? null : false) },
    ],
    toDOM: () => ["strong", 0],
  },
  // Version 1 allowed no other mark on code. A link to a piece of code is common, though.
  code: {
    code: true,
    excludes: "code textStyle bold italic strike underline highlight",
    parseDOM: [{ tag: "code" }],
    toDOM: () => ["code", 0],
  },
  italic: {
    parseDOM: [{ tag: "em" }, { tag: "i" }, { style: "font-style=italic" }],
    toDOM: () => ["em", 0],
  },
  strike: {
    parseDOM: [{ tag: "s" }, { tag: "del" }, { tag: "strike" }, { style: "text-decoration=line-through" }],
    toDOM: () => ["s", 0],
  },
  underline: {
    parseDOM: [{ tag: "u" }, { style: "text-decoration=underline" }],
    toDOM: () => ["u", 0],
  },
  highlight: {
    attrs: { color: { default: null } },
    parseDOM: [{ tag: "mark", getAttrs: (dom) => ({ color: colorOf(dom.getAttribute("data-color")) }) }],
    toDOM: ({ attrs }) => [
      "mark",
      attributes({ "data-color": attrs.color, style: colorOf(attrs.color) && `background-color: ${attrs.color}` }),
      0,
    ],
  },
} satisfies Record<string, MarkSpec>;

/** Links may only open pages, mail, phone numbers and places in the same site. */
export const safeUrl = (url: string | null): string | null => {
  // Browsers ignore these characters, so "java\nscript:" would run.
  const readable = [...(url ?? "")].filter((char) => char > " " && char !== "\u007f").join("");
  const scheme = /^([a-z][a-z\d+.-]*):/i.exec(readable)?.[1]?.toLowerCase();
  return url && (!scheme || ["http", "https", "mailto", "tel", "sms"].includes(scheme)) ? url : null;
};

export const documentSchema = new Schema({ nodes, marks });
export type DocumentSchema = typeof documentSchema;
export type BlockAttrs = Attrs & { id: string | null };
