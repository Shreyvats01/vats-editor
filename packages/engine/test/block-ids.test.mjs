import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { test } from "node:test";
import { baseKeymap, deleteSelection, lift, setBlockType, splitBlock } from "prosemirror-commands";
import { Slice } from "prosemirror-model";
import { liftListItem, sinkListItem, splitListItem, wrapInList } from "prosemirror-schema-list";
import { AllSelection, EditorState, TextSelection } from "prosemirror-state";
import { createRandom } from "./random.mjs";
import { sample, source } from "./setup.mjs";

const { blockIds, documentSchema: schema, isBlock, withBlockIds } = source;
const { nodes } = schema;

const text = (value) => (value ? schema.text(value) : null);
const p = (id, value = id) => nodes.paragraph.create({ id }, text(value));
const plain = (value) => nodes.paragraph.create(null, text(value));
const item = (id, ...rest) => nodes.listItem.create({ id }, [plain(id), ...rest]);
const list = (...items) => nodes.bulletList.create(null, items);
const doc = (...blocks) => nodes.doc.create(null, blocks);

const open = (doc) => EditorState.create({ doc, plugins: [blockIds()] });
const at = (state, pos, to = pos) => state.apply(state.tr.setSelection(TextSelection.create(state.doc, pos, to)));
/** Places the cursor right before the given text. */
const find = (state, value, offset = 0) => {
  let found = -1;
  state.doc.descendants((node, pos) => {
    if (node.isText && node.text.startsWith(value)) found = pos + offset;
  });
  return at(state, found);
};
const run = (state, command) => {
  let next = state;
  assert.ok(
    command(
      state,
      (tr) => {
        next = state.apply(tr);
      },
      undefined,
    ),
    "the command applies",
  );
  return next;
};

/** Each block as `id type: text`. Ids that are new since the start show as `new`. */
const show = (doc) => {
  const lines = [];
  doc.descendants((node, _pos, parent, index) => {
    if (isBlock(node, parent, index)) {
      const words = node.isTextblock ? node.textContent : (node.firstChild?.textContent ?? "");
      const { id } = node.attrs;
      lines.push(`${/^[a-z]$/.test(id) ? id : "new"} ${node.type.name}: ${words}`);
    }
  });
  return lines;
};

const problems = (doc) => {
  const seen = new Set();
  const found = [];
  doc.descendants((node, pos, parent, index) => {
    if (node.type.spec.attrs?.id === undefined) return;
    const { id } = node.attrs;
    if (!isBlock(node, parent, index)) {
      if (id) found.push(`${node.type.name} at ${pos} is no block but has an id`);
    } else if (!id) found.push(`${node.type.name} at ${pos} has no id`);
    else if (seen.has(id)) found.push(`${node.type.name} at ${pos} shares its id`);
    seen.add(id);
  });
  return found;
};

test("the Rust tests use the current schema", () => {
  const file = new URL("../../../crates/vats-core/tests/support/schema.json", import.meta.url);
  const current = `${JSON.stringify(JSON.parse(source.schemaToJson(schema)), null, 2)}\n`;
  if (process.env.UPDATE) writeFileSync(file, current);
  assert.equal(readFileSync(file, "utf8"), current, "run the tests with UPDATE=1 to write the file again");
});

test("the document of version 1 opens with its content unchanged and an id on every block", () => {
  const opened = withBlockIds(schema.nodeFromJSON(sample.toJSON()));
  opened.check();
  assert.deepEqual(problems(opened), []);
  assert.equal(opened.textContent, sample.textContent);
  assert.equal(opened.content.size, sample.content.size);
  assert.deepEqual(withBlockIds(opened).toJSON(), opened.toJSON(), "opening it again changes nothing");
});

test("the colors of version 1 get names, and its default color goes away", () => {
  const text = (words, type, color) => ({ type: "text", text: words, marks: [{ type, attrs: { color } }] });
  const old = [
    text("one ", "textStyle", "#9333EA"),
    text("two ", "highlight", "var(--novel-highlight-yellow)"),
    text("three ", "textStyle", "var(--novel-black)"),
    text("four ", "highlight", "var(--novel-highlight-default)"),
    text("five", "textStyle", "#123456"),
  ];
  const page = schema.nodeFromJSON({ type: "doc", content: [{ type: "paragraph", content: old }] });
  const upgraded = source.withColorNames(page);
  upgraded.check();
  const found = [];
  upgraded.firstChild.forEach((node) => found.push([node.text, node.marks[0]?.attrs.color]));
  assert.deepEqual(found, [
    ["one ", "purple"],
    ["two ", "yellow"],
    ["three four ", undefined],
    ["five", "#123456"],
  ]);
  assert.equal(source.withColorNames(upgraded), upgraded, "a current document stays the same");
});

test("Enter gives the new line a new id", () => {
  const start = open(doc(p("a", "one two"), p("b")));
  assert.deepEqual(show(run(find(start, "one", 3), splitBlock).doc), [
    "a paragraph: one",
    "new paragraph:  two",
    "b paragraph: b",
  ]);
});

test("Enter at the start of a line pushes the text down together with its id", () => {
  const start = open(doc(p("a"), p("b")));
  assert.deepEqual(show(run(find(start, "b"), splitBlock).doc), [
    "a paragraph: a",
    "new paragraph: ",
    "b paragraph: b",
  ]);
});

test("a block keeps its id when it changes type", () => {
  const start = open(doc(p("a"), p("b")));
  const heading = run(find(start, "b"), setBlockType(nodes.heading, { level: 2 }));
  assert.deepEqual(show(heading.doc), ["a paragraph: a", "b heading: b"]);
  const code = run(heading, setBlockType(nodes.codeBlock));
  assert.deepEqual(show(code.doc), ["a paragraph: a", "b codeBlock: b"]);
});

test("a block keeps its id on the way into a list and out of it", () => {
  const start = open(doc(p("a"), p("b"), p("c")));
  const listed = run(find(start, "b"), wrapInList(nodes.bulletList));
  assert.deepEqual(show(listed.doc), ["a paragraph: a", "b listItem: b", "c paragraph: c"]);
  assert.deepEqual(problems(listed.doc), []);
  const lifted = run(listed, liftListItem(nodes.listItem));
  assert.deepEqual(show(lifted.doc), ["a paragraph: a", "b paragraph: b", "c paragraph: c"]);
});

test("list items keep their ids when split, indented and lifted", () => {
  const start = open(doc(list(item("a"), item("b"), item("c"))));
  const split = run(find(start, "b", 1), splitListItem(nodes.listItem));
  assert.deepEqual(show(split.doc), ["a listItem: a", "b listItem: b", "new listItem: ", "c listItem: c"]);
  const nested = run(find(start, "b"), sinkListItem(nodes.listItem));
  assert.deepEqual(show(nested.doc), ["a listItem: a", "b listItem: b", "c listItem: c"]);
  assert.deepEqual(show(run(nested, liftListItem(nodes.listItem)).doc), show(start.doc));
  const before = run(find(start, "b"), splitListItem(nodes.listItem));
  assert.deepEqual(show(before.doc), ["a listItem: a", "new listItem: ", "b listItem: b", "c listItem: c"]);
});

test("a pasted copy gets new ids, and a moved block keeps its own", () => {
  const start = open(doc(p("a"), p("b"), list(item("c"), item("d"))));
  const copy = new Slice(start.doc.content, 0, 0);
  const pasted = start.apply(start.tr.replace(0, 0, copy));
  assert.deepEqual(problems(pasted.doc), []);
  assert.deepEqual(show(pasted.doc).slice(4), show(start.doc), "the original keeps its ids");

  const size = start.doc.firstChild.nodeSize;
  const moved = start.apply(start.tr.delete(0, size).insert(size, p("a")));
  assert.deepEqual(show(moved.doc).slice(0, 2), ["b paragraph: b", "a paragraph: a"]);
});

test("every block has exactly one id after thousands of random edits", () => {
  const { paragraph, heading, codeBlock, bulletList, orderedList, taskList, listItem, taskItem, blockquote } = nodes;
  const commands = [
    ...[splitBlock, lift, deleteSelection, baseKeymap.Backspace, baseKeymap.Delete, baseKeymap.Enter],
    ...[paragraph, heading, codeBlock].map((type) => setBlockType(type)),
    ...[bulletList, orderedList, taskList].map((type) => wrapInList(type)),
    ...[listItem, taskItem].flatMap((type) => [splitListItem(type), sinkListItem(type), liftListItem(type)]),
    (state, dispatch) => {
      const range = state.selection.$from.blockRange(state.selection.$to);
      if (range?.depth === 0) dispatch(state.tr.wrap(range, [{ type: blockquote }]));
    },
  ];
  for (let seed = 1; seed <= Number(process.env.SEEDS ?? 60); seed++) {
    const random = createRandom(seed);
    let state = open(withBlockIds(doc(p("a", "one two"), list(item("b"), item("c", list(item("d")))), p("e"))));
    for (let i = 0; i < 60; i++) {
      const { doc } = state;
      const anywhere = () => TextSelection.near(doc.resolve(random.below(doc.content.size + 1)), random.pick([-1, 1]));
      const [start, end] = [anywhere(), random.chance(0.6) ? null : anywhere()];
      state = state.apply(
        state.tr.setSelection(
          end ? TextSelection.between(start.$from, end.$to) : random.chance(0.02) ? new AllSelection(doc) : start,
        ),
      );
      const kind = random.below(10);
      if (kind === 0) state = state.apply(state.tr.insertText("text"));
      else if (kind === 1) {
        const from = random.below(doc.content.size);
        const slice = doc.slice(from, from + random.below(doc.content.size - from + 1));
        state = state.apply(state.tr.replaceSelection(slice));
      } else if (doc.nodeSize < 1500)
        random.pick(commands)(state, (tr) => {
          state = state.apply(tr);
        });
      else state = state.apply(state.tr.delete(0, random.below(doc.content.size)));
      assert.deepEqual(problems(state.doc), [], `seed ${seed}, edit ${i}`);
    }
  }
});
