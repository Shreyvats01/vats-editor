import assert from "node:assert/strict";
import { test } from "node:test";
import { Transform } from "prosemirror-transform";
import { createRandom } from "./random.mjs";
import { converter, sample, source } from "./setup.mjs";

const { documentSchema: schema, withBlockIds, safeUrl } = source;
const { nodes, marks } = schema;
const { htmlToDoc, markdownToDoc, docToHtml, docToMarkdown } = converter;

const open = (json) => {
  const doc = schema.nodeFromJSON(JSON.parse(json));
  doc.check();
  return doc;
};

/** Text that means something in Markdown or HTML, which it must not do here. */
const TRICKY = [
  ...["word", "two words", "é", "日本", "😀", "a", "B1", "snake_case_name", "don't", "x"],
  ...["*", "**", "_", "__", "~~", "~", "`", "``", "\\", "\\*", "$", "$5", "$x$", "=", "==", "^", ":", "!"],
  ...["#", "# x", "## ", "-", "- x", "+ x", "1.", "1. x", "2) x", "> x", ">", "|", "| a | b |", "---", "===", "***"],
  ...["[", "]", "(", ")", "[x](y)", "![x](y)", "[ ] x", "[^1]", "[a]: b", "{x}", "<", "<b>", "</p>", "<!--", "-->"],
  ...[
    "<script>",
    "&",
    "&amp;",
    "&copy",
    "&copy;",
    "&#32;",
    '"',
    "'",
    "https://a.b/c?d=e&f=g",
    "http://",
    "www.a.b",
    "a@b.c",
  ],
  ...["```", "~~~", "    x", "\u200b", "\u00ad", "\u2028", "://", "h", "ttps://a.b", "<https://a.b>", "10\u00a0km"],
];
const URLS = [
  ...["https://a.b/", "https://a.b/c_(d)", "https://a.b/?x=1&copy=2&lt;=3", "/page#place", "mailto:a@b.c", "#x", "a b"],
  ...[
    "https://é.b/日本?q=*_*",
    "https://a.b/)",
    'https://a.b/"',
    "https://a.b/<>",
    "https://a.b/\\",
    "https://a.b/[x]",
  ],
];
const IMAGES = [...URLS.filter((url) => !/^(mailto|#)/.test(url)), "data:image/png;base64,AA==", "blob:https://a.b/1"];
const COLORS = ["#ff0000", "red", "rgb(1, 2, 3)", "var(--novel-highlight-blue)", "black"];

const createPages = (random) => {
  const words = (most = 4) => {
    let text = "";
    for (let i = random.below(most); i >= 0; i--) text += random.pick(TRICKY) + random.pick(["", " ", " ", "  "]);
    return text;
  };
  const maybe = (value, chance = 0.3) => (random.chance(chance) ? value() : null);
  const someMarks = () => {
    let set = [];
    const add = (mark) => {
      set = mark.addToSet(set);
    };
    for (const name of ["bold", "italic", "strike", "underline", "code"]) {
      if (random.chance(0.15)) add(marks[name].create());
    }
    if (random.chance(0.15)) add(marks.link.create({ href: random.pick(URLS), title: maybe(words) }));
    if (random.chance(0.1)) add(marks.textStyle.create({ color: random.pick(COLORS) }));
    if (random.chance(0.1)) add(marks.highlight.create({ color: maybe(() => random.pick(COLORS), 0.6) }));
    return set;
  };
  const inline = () => {
    if (random.chance(0.08)) return [];
    const parts = Array.from({ length: 1 + random.below(4) }, () => {
      if (random.chance(0.12)) return nodes.hardBreak.create(null, null, someMarks());
      if (random.chance(0.12))
        return nodes.math.create({
          latex: random.pick(["x^2", "a_1 * b_2", " x ", "\\$", "a$b", "\\frac{1}{2}", "<a>", "x\ny"]),
        });
      if (random.chance(0.05)) return schema.text("https://a.b/x", [marks.link.create({ href: "https://a.b/x" })]);
      return schema.text(words(), someMarks());
    });
    // A line of nothing but spaces counts as empty.
    return parts.some((part) => !part.isText || part.text.trim()) ? parts : [schema.text("x"), ...parts];
  };
  const list = (name, depth) => {
    const isTasks = name === "taskList";
    const attrs = { tight: random.chance(0.7) };
    if (name === "orderedList")
      Object.assign(attrs, { start: random.pick([1, 1, 0, 3, 999]), type: maybe(() => "a", 0.1) });
    const items = Array.from({ length: 1 + random.below(3) }, () =>
      (isTasks ? nodes.taskItem : nodes.listItem).create(isTasks ? { checked: random.chance(0.5) } : null, [
        nodes.paragraph.create(null, inline()),
        ...(random.chance(0.4) ? blocks(depth + 1, 2) : []),
      ]),
    );
    return nodes[name].create(isTasks ? null : attrs, items);
  };
  const code = () =>
    Array.from({ length: random.below(4) }, () => random.pick([...TRICKY, "", "\n", "\n\n", "  "])).join(
      random.pick(["", " ", "\n"]),
    );
  const makers = [
    () => nodes.paragraph.create(null, inline()),
    () => nodes.paragraph.create(null, inline()),
    () => nodes.heading.create({ level: 1 + random.below(6) }, inline()),
    () => {
      const text = code();
      const attrs = {
        language: random.pick([null, null, "ts", "c++", "x y", "theme=x"]),
        theme: maybe(() => random.pick(["dark", "a b"]), 0.2),
        showLineNumbers: random.chance(0.2),
      };
      return nodes.codeBlock.create(attrs, text ? schema.text(text) : null);
    },
    () => nodes.horizontalRule.create(),
    () =>
      nodes.image.create({
        src: random.pick(IMAGES),
        alt: maybe(() => `x${words()}`, 0.6),
        title: maybe(() => `x${words()}`),
        width: maybe(() => random.pick([200, "50%"])),
        height: maybe(() => 100, 0.1),
        caption: maybe(() => `x${words()}`.trim().replace(/\s+/g, " ")),
        align: maybe(() => random.pick(["left", "center", "right"]), 0.2),
      }),
    () => nodes.youtube.create({ src: "https://www.youtube.com/watch?v=x&t=1", start: random.pick([0, 9]) }),
    () => nodes.twitter.create({ src: "https://x.com/a/status/1" }),
    (depth) => nodes.blockquote.create(null, blocks(depth + 1, 3)),
    (depth) => list("bulletList", depth),
    (depth) => list("orderedList", depth),
    (depth) => list("taskList", depth),
  ];
  const blocks = (depth, most) =>
    Array.from({ length: 1 + random.below(most) }, () => random.pick(depth > 3 ? makers.slice(0, 8) : makers)(depth));
  return () => withBlockIds(nodes.doc.create(null, blocks(0, 6)));
};

/** What has to be the same afterwards. Ids are new, and `markdown` leaves out what Markdown cannot say. */
const meaning = (doc, markdown) => {
  const attrsOf = ({ attrs: { id, ...attrs } }) => attrs;
  const line = (block) => {
    const pieces = [];
    block.forEach((node) => {
      const written = node.marks.map((mark) => [mark.type.name, mark.attrs]);
      // Bold spaces look like any others.
      const blank = written.filter(([name]) => !markdown || (name !== "bold" && name !== "italic"));
      if (node.isText) for (const char of node.text) pieces.push([char, char === " " ? blank : written]);
      else {
        const seen = markdown ? blank.filter(([name]) => name !== "code") : blank;
        pieces.push([node.type.name, node.attrs, node.type.name === "hardBreak" ? seen : []]);
      }
    });
    return pieces;
  };
  const isSimple = (item) => item.childCount === 1;
  const visit = (node) => {
    if (node.isTextblock) return [node.type.name, attrsOf(node), node.type.spec.code ? node.textContent : line(node)];
    const attrs = attrsOf(node);
    if (markdown && "tight" in attrs && !attrs.type) {
      const items = node.content.content;
      const follows = (child) =>
        child.type.isInGroup("list") &&
        (child.type !== nodes.orderedList || child.attrs.start === 1) &&
        !child.attrs.type;
      const single = items.length === 1 && isSimple(items[0]);
      const needsGap = items.some((item) => item.content.content.slice(1).some((child) => !follows(child)));
      attrs.tight = single || (attrs.tight && !needsGap);
    }
    return [node.type.name, attrs, node.content.content.map(visit)];
  };
  const result = visit(doc);
  const isEmpty = ([name, , content]) => name === "paragraph" && content.length === 0;
  if (markdown) while (result[2].length && isEmpty(result[2].at(-1))) result[2].pop();
  if (!result[2].length) result[2].push(["paragraph", {}, []]);
  return result;
};

/** Ways to make a page a little smaller, the largest steps first. */
function* smaller(doc) {
  const found = [];
  doc.descendants((node, from) => {
    found.push([node, from]);
  });
  const without = (from, to) => new Transform(doc).delete(from, to).doc;
  for (const [node, from] of found) if (node.isBlock) yield without(from, from + node.nodeSize);
  for (const [node] of found) {
    if (!node.isBlock || node.isTextblock) continue;
    for (const child of node.children) if (child.type.isInGroup("block")) yield nodes.doc.create(null, child);
  }
  for (const [node, from] of found) if (node.isInline) yield without(from, from + node.nodeSize);
  for (const [node, from] of found) {
    for (const mark of node.marks) yield new Transform(doc).removeMark(from, from + node.nodeSize, mark).doc;
    if (node.isText) for (let at = 0; at < node.nodeSize; at++) yield without(from + at, from + at + 1);
  }
}

/** The smallest part of a page that still goes wrong, to look at. */
const shrink = (doc, fails) => {
  let tries = 2000;
  for (const page of smaller(doc)) {
    if (tries-- === 0) break;
    if (page.childCount && !page.eq(doc) && fails(page)) return shrink(page, fails);
  }
  return doc;
};

const SEEDS = Number(process.env.SEEDS ?? 1500);
const FIRST = Number(process.env.FIRST ?? 1);
for (const [name, write, read] of [
  ["HTML", docToHtml, htmlToDoc],
  ["Markdown", docToMarkdown, markdownToDoc],
]) {
  test(`every block survives a trip through ${name}`, () => {
    const isMarkdown = name === "Markdown";
    const check = (doc, message) => {
      const text = write(JSON.stringify(doc));
      const back = open(read(text));
      assert.deepEqual(meaning(back, isMarkdown), meaning(doc, isMarkdown), message);
      // Once it has made the trip, it no longer changes at all.
      const second = write(JSON.stringify(back));
      assert.equal(write(read(second)), second, message);
    };
    const fails = (doc) => {
      try {
        check(doc);
        return false;
      } catch {
        return true;
      }
    };
    for (let seed = FIRST; seed < FIRST + SEEDS; seed++) {
      const doc = createPages(createRandom(seed))();
      if (!fails(doc)) continue;
      const small = shrink(doc, fails);
      const text = write(JSON.stringify(small));
      check(small, `seed ${seed}\n${JSON.stringify(small)}\n--- ${name}\n${text}\n--- read as\n${read(text)}`);
    }
  });
}

test("the page of version 1 survives both", () => {
  const doc = schema.nodeFromJSON(sample.toJSON());
  for (const markdown of [false, true]) {
    const back = markdown
      ? markdownToDoc(docToMarkdown(JSON.stringify(doc)))
      : htmlToDoc(docToHtml(JSON.stringify(doc)));
    assert.deepEqual(meaning(open(back), markdown), meaning(doc, markdown));
  }
});

test("both sides agree on which links are safe", () => {
  const urls = [
    "https://a.b",
    "HTTP://a",
    "mailto:a",
    "tel:1",
    "sms:1",
    "ftp://a",
    "javascript:x",
    " java\nscript:x",
    "/a:b",
    "a/b",
    "#a",
    "",
    "\u0001javascript:x",
    "x-y:z",
    "1a:b",
    "data:x",
  ];
  for (const url of urls) {
    const link = [{ type: "link", attrs: { href: url } }];
    const doc = { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "x", marks: link }] }] };
    assert.equal(docToHtml(JSON.stringify(doc)).includes("<a "), safeUrl(url) !== null, JSON.stringify(url));
  }
});
