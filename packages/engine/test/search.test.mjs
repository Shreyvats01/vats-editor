import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { Node } from "prosemirror-model";
import { Step } from "prosemirror-transform";
import { createRandom } from "./random.mjs";
import { createEngine, engineDoc, freeEngines, source } from "./setup.mjs";

const { nodes, marks } = source.documentSchema;
const schema = source.documentSchema;
afterEach(freeEngines);

const paragraph = (...content) => nodes.paragraph.create(null, content);
const bold = (text) => schema.text(text, [marks.bold.create()]);
const page = (...blocks) => nodes.doc.create(null, blocks);
const find = (doc, text, matchCase = false, wholeWord = false) => {
  const ends = createEngine(doc).find(text, matchCase, wholeWord);
  return Array.from({ length: ends.length / 2 }, (_, i) => doc.textBetween(ends[2 * i], ends[2 * i + 1]));
};
const replaceAll = (doc, text, replacement, matchCase = false, wholeWord = false) => {
  const engine = createEngine(doc);
  const answer = engine.replaceAll(text, matchCase, wholeWord, replacement, 0, 0, 0);
  const steps = answer ? JSON.parse(answer).steps : [];
  const result = steps.reduce((doc, step) => Step.fromJSON(schema, step).apply(doc).doc, doc);
  assert.ok(Node.fromJSON(schema, engineDoc(engine)).eq(result), "page and engine agree");
  if (answer) {
    engine.undo(0, 0);
    assert.ok(Node.fromJSON(schema, engineDoc(engine)).eq(doc), "one undo takes all of it back");
  }
  return result;
};

test("finds text whatever its case or style", () => {
  const doc = page(paragraph(schema.text("Some st"), bold("yle"), schema.text("d, STYLE")), paragraph(bold("style")));
  assert.deepEqual(find(doc, "style"), ["style", "STYLE", "style"]);
  assert.deepEqual(find(doc, "style", true), ["style", "style"]);
  assert.deepEqual(find(doc, "style", false, true), ["STYLE", "style"]);
  assert.deepEqual(find(doc, ""), []);
  assert.deepEqual(find(doc, "none"), []);
});

test("finds text in other scripts, and only complete characters", () => {
  const doc = page(paragraph(schema.text("ÉCOLE İstanbul Straße 日本語 👩‍👧 e\u0301t e\u0301 a\u00a0b")));
  assert.deepEqual(find(doc, "école"), ["ÉCOLE"]);
  assert.deepEqual(find(doc, "STRASSE"), []);
  assert.deepEqual(find(doc, "本"), ["本"]);
  assert.deepEqual(find(doc, "👩"), []);
  assert.deepEqual(find(doc, "👧"), []);
  assert.deepEqual(find(doc, "👩‍👧"), ["👩‍👧"]);
  assert.deepEqual(find(doc, "e\u0301t"), ["e\u0301t"]);
  assert.deepEqual(find(doc, "a b"), ["a\u00a0b"]);
  // The capital İ is two characters in lower case, and half of it is no match.
  assert.deepEqual(find(doc, "istanbul"), []);
  assert.deepEqual(find(doc, "İstanbul"), ["İstanbul"]);
});

test("does not find text across blocks, line breaks or equations", () => {
  const breaks = paragraph(
    schema.text("a"),
    nodes.hardBreak.create(),
    schema.text("b"),
    nodes.math.create(),
    schema.text("c"),
  );
  assert.deepEqual(find(page(paragraph(schema.text("xa")), breaks), "ab"), []);
  assert.deepEqual(find(page(paragraph(schema.text("xa")), breaks), "bc"), []);
  assert.deepEqual(find(page(paragraph(schema.text("\ufffc"))), "\ufffc"), ["\ufffc"]);
});

test("replaces everything, and new words look like the old ones", () => {
  const doc = page(
    paragraph(schema.text("one "), bold("tw"), schema.text("o three")),
    nodes.codeBlock.create(null, schema.text("two\ntwo")),
  );
  const result = replaceAll(doc, "two", "2\n2");
  assert.equal(result.toString(), 'doc(paragraph("one ", bold("2 2"), " three"), codeBlock("2\\n2\\n2\\n2"))');
  assert.equal(replaceAll(doc, "two", "").textContent, "one  three\n");
  assert.ok(replaceAll(doc, "none", "x").eq(doc));
});

test("agrees with a simple search on random text", () => {
  let total = 0;
  for (let seed = 1; seed <= Number(process.env.SEEDS ?? 1500); seed++) {
    const random = createRandom(seed);
    const word = (most) =>
      Array.from({ length: 1 + random.below(most) }, () => random.pick([..."aabbAB _😀é"])).join("");
    const blocks = Array.from({ length: 1 + random.below(4) }, () =>
      paragraph(
        ...Array.from({ length: random.below(5) }, () => (random.chance(0.5) ? bold(word(5)) : schema.text(word(5)))),
      ),
    );
    const doc = page(nodes.blockquote.create(null, blocks), ...blocks);
    const [text, matchCase, wholeWord] = [word(3), random.chance(0.5), random.chance(0.3)];

    const pattern = text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const inWord = /[\p{L}\p{N}_]/u;
    const before = wholeWord && inWord.test([...text][0]) ? "(?<![\\p{L}\\p{N}_])" : "";
    const after = wholeWord && inWord.test([...text].at(-1)) ? "(?![\\p{L}\\p{N}_])" : "";
    const regexp = new RegExp(before + pattern + after, matchCase ? "gu" : "giu");
    const expected = [];
    doc.descendants((node, pos) => {
      if (!node.isTextblock) return true;
      for (const { index } of node.textContent.matchAll(regexp))
        expected.push(pos + 1 + index, pos + 1 + index + text.length);
      return false;
    });
    const found = [...createEngine(doc).find(text, matchCase, wholeWord)];
    assert.deepEqual(found, expected, `seed ${seed}: "${text}" in ${doc}`);

    total += found.length / 2;

    const replacement = random.pick(["", "x", "longer 😀"]);
    const texts = [];
    replaceAll(doc, text, replacement, matchCase, wholeWord).descendants((node) => {
      if (node.isTextblock) texts.push(node.textContent);
    });
    const wanted = [];
    doc.descendants((node) => {
      if (node.isTextblock) wanted.push(node.textContent.replace(regexp, replacement));
    });
    assert.deepEqual(texts, wanted, `seed ${seed}: "${text}" to "${replacement}"`);
    if (seed % 100 === 0) freeEngines();
  }
  assert.ok(total > 500, `the random texts held ${total} matches`);
});
