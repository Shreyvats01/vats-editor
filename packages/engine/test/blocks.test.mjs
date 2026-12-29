import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { Node } from "prosemirror-model";
import { Step } from "prosemirror-transform";
import { createRandom } from "./random.mjs";
import { createEngine, engineDoc, freeEngines, source } from "./setup.mjs";

const { documentSchema: schema, isBlock, withBlockIds } = source;
const { nodes } = schema;
afterEach(freeEngines);

/** A page with every kind of block. Each text is different, so that none can go missing unnoticed. */
const randomPage = (random) => {
  let count = 0;
  const text = () => schema.text(`text ${++count}`);
  const inline = () => {
    const parts = [text()];
    if (random.chance(0.15)) parts.push(nodes.hardBreak.create(), text());
    if (random.chance(0.15)) parts.push(nodes.math.create({ latex: "x" }));
    if (random.chance(0.15)) parts.push(schema.text(`bold ${++count}`, [schema.marks.bold.create()]));
    return random.chance(0.05) ? [] : parts;
  };
  const list = (type, itemType, depth) =>
    type.create(
      type === nodes.orderedList ? { start: random.pick([1, 1, 3]) } : null,
      Array.from({ length: 1 + random.below(3) }, () =>
        itemType.create(itemType === nodes.taskItem ? { checked: random.chance(0.5) } : null, [
          nodes.paragraph.create(null, inline()),
          ...(random.chance(0.35) ? blocks(depth + 1, 2) : []),
        ]),
      ),
    );
  const makers = [
    () => nodes.paragraph.create(null, inline()),
    () => nodes.paragraph.create(null, inline()),
    () => nodes.heading.create({ level: 1 + random.below(3) }, inline()),
    () => nodes.codeBlock.create({ language: "ts" }, schema.text(`code ${++count}\nline ${count}`)),
    () => nodes.horizontalRule.create(),
    () => nodes.image.create({ src: `${++count}.png` }),
    (depth) => nodes.blockquote.create(null, blocks(depth + 1, 3)),
    (depth) => list(nodes.bulletList, nodes.listItem, depth),
    (depth) => list(nodes.orderedList, nodes.listItem, depth),
    (depth) => list(nodes.taskList, nodes.taskItem, depth),
  ];
  const blocks = (depth, most) =>
    Array.from({ length: 1 + random.below(most) }, () => random.pick(depth > 2 ? makers.slice(0, 6) : makers)(depth));
  return withBlockIds(nodes.doc.create(null, blocks(0, 6)));
};

/** The text of a block, whichever way it breaks lines. */
const lineOf = (block) =>
  block
    .textBetween(0, block.content.size, "", (leaf) => (leaf.type === nodes.hardBreak ? " " : ""))
    .replaceAll("\n", " ");
const linesOf = (doc) => {
  const lines = [];
  doc.descendants((node) => {
    if (node.isTextblock && node.textContent) lines.push(lineOf(node));
    if (node.type === nodes.image) lines.push(node.attrs.src);
    return !node.isTextblock;
  });
  return lines;
};
const idsOf = (doc, quotes = true) => {
  const ids = [];
  doc.descendants((node, _pos, parent, index) => {
    if (!isBlock(node, parent, index)) assert.ok(!node.attrs.id, "only blocks have ids");
    else if (node.type !== nodes.blockquote || quotes) ids.push(node.attrs.id);
    return !node.isTextblock;
  });
  return ids;
};

/** The word around a position in the text, to see whether the cursor stayed with it. */
const lineAt = (doc, pos) => {
  const $pos = doc.resolve(pos);
  return $pos.parent.isTextblock ? lineOf($pos.parent) : null;
};

/** Whether a selection ends at the very start of a line, and so only touches it. */
const onlyTouches = (doc, from, to) => {
  const $to = doc.resolve(to);
  return from < to && $to.parent.isTextblock && $to.parentOffset === 0;
};
const lineBefore = (doc, to) => {
  let line = null;
  doc.nodesBetween(0, to, (node, pos) => {
    if (node.isTextblock && pos + node.nodeSize < to) line = lineOf(node);
    return !node.isTextblock;
  });
  return line;
};

const TARGETS = [
  ["paragraph", {}],
  ["heading", { level: 2 }],
  ["codeBlock", {}],
  ["bulletList", {}],
  ["orderedList", {}],
  ["taskList", {}],
  ["blockquote", {}],
];

test("block commands never lose text, and undo takes them back exactly", () => {
  const counts = {};
  for (let seed = 1; seed <= Number(process.env.SEEDS ?? 1500); seed++) {
    const random = createRandom(seed);
    let doc = randomPage(random);
    const engine = createEngine(doc);
    for (let i = 0; i < 6; i++) {
      const size = doc.content.size;
      const anchor = random.below(size + 1);
      const head = random.chance(0.6) ? anchor : random.below(size + 1);
      const command = random.pick([
        "moveUp",
        "moveDown",
        "duplicate",
        "delete",
        "nest",
        "unnest",
        "turnInto",
        "moveBlocks",
      ]);
      const where = `seed ${seed}, step ${i}: ${command} ${anchor}-${head} on ${doc}`;
      const target = random.pick(TARGETS);
      let answer;
      if (command === "turnInto")
        answer = engine.turnInto(anchor, head, target[0], JSON.stringify(target[1]), i * 1000);
      else if (command === "moveBlocks") answer = engine.moveBlocks(anchor, head, random.below(size + 1), i * 1000);
      else answer = engine.editBlocks(anchor, head, command, i * 1000);
      counts[`${command}${answer ? "" : " refused"}`] = (counts[`${command}${answer ? "" : " refused"}`] ?? 0) + 1;
      if (!answer) {
        assert.ok(Node.fromJSON(schema, engineDoc(engine)).eq(doc), where);
        continue;
      }

      const { steps, selection } = JSON.parse(answer);
      let next = doc;
      for (const step of steps) {
        const result = Step.fromJSON(schema, step).apply(next);
        assert.equal(result.failed, null, where);
        next = result.doc;
      }
      next.check();
      assert.ok(Node.fromJSON(schema, engineDoc(engine)).eq(next), `page and engine agree, ${where}`);

      const [before, after] = [linesOf(doc), linesOf(next)];
      const ids = idsOf(next).filter(Boolean);
      assert.equal(new Set(ids).size, ids.length, `ids stay unique, ${where}`);
      if (["nest", "unnest", "turnInto"].includes(command)) assert.deepEqual(after, before, `order of lines, ${where}`);
      if (command.startsWith("move")) {
        assert.deepEqual([...after].sort(), [...before].sort(), `all lines, ${where}`);
        // A quote disappears once everything has moved out of it.
        const kept = (page) => idsOf(page, false).filter(Boolean).sort();
        assert.deepEqual(kept(next), kept(doc), `all ids, ${where}`);
      }
      if (command === "turnInto" && !["blockquote"].includes(target[0])) {
        const known = new Set(idsOf(doc));
        assert.ok(
          ids.every((id) => known.has(id)),
          `no ids made up, ${where}`,
        );
      }
      if (command === "delete")
        assert.ok(
          after.every((line) => before.includes(line)),
          where,
        );
      if (command === "duplicate") for (const line of before) assert.ok(after.includes(line), where);
      for (const [was, is] of selection
        ? [
            [anchor, selection.anchor],
            [head, selection.head],
          ]
        : []) {
        const line = lineAt(doc, was);
        // Whether such a line is left out or taken along depends on the blocks around it.
        if (onlyTouches(doc, was === head ? anchor : head, was) && lineAt(next, is) !== line) {
          assert.ok([lineBefore(doc, was), null].includes(lineAt(next, is)), `ends with the line before, ${where}`);
          continue;
        }
        if (line) assert.equal(lineAt(next, is), line, `the cursor stays in its line, ${where}`);
      }

      const undone = JSON.parse(engine.undo(0, 0));
      assert.deepEqual(undone.selection, { anchor, head });
      assert.ok(Node.fromJSON(schema, engineDoc(engine)).eq(doc), `undo, ${where}`);
      engine.redo(0, 0);
      assert.ok(Node.fromJSON(schema, engineDoc(engine)).eq(next), `redo, ${where}`);
      doc = next;
    }
    if (seed % 100 === 0) freeEngines();
  }
  if (process.env.SHOW) console.log(counts);
});
