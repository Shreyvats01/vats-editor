// Compares the Rust engine with the original ProseMirror packages on random edits.
// More runs: EDITS=100000 pnpm test:compare. A failure prints the seed to repeat it with SEED=<n>.
import assert from "node:assert/strict";
import { test } from "node:test";
import { setBlockType, toggleMark } from "prosemirror-commands";
import { history, redo, undo } from "prosemirror-history";
import { EditorState, TextSelection } from "prosemirror-state";
import { Step } from "prosemirror-transform";
import {
  createRandom,
  operationNames,
  randomDoc,
  randomEdit,
  randomMark,
  randomRange,
  randomRawStep,
  splitsPair,
} from "./random.mjs";
import { createEngine, engineDoc, freeEngines, sample, schema, stepsJson } from "./setup.mjs";

const EDITS = Number(process.env.EDITS ?? 4000);
const PER_DOCUMENT = 25;
const seeds = (count) => {
  const first = Number(process.env.SEED ?? 1);
  return process.env.SEED ? [first] : Array.from({ length: Math.ceil(count) }, (_, i) => first + i);
};

/** Runs every seed and reports the failures together, grouped by what went wrong. */
const compare = (count, run) => {
  const failures = new Map();
  let checks = 0;
  for (const seed of seeds(count)) {
    let what = "setup";
    try {
      run(createRandom(seed), (name) => {
        what = name;
        checks++;
      });
    } catch (error) {
      const list = failures.get(what) ?? [];
      list.push({ seed, message: String(error.message).slice(0, 700) });
      failures.set(what, list);
    }
    freeEngines();
  }
  const report = [...failures].map(
    ([name, list]) => `* ${name}: ${list.length}, seed ${list[0].seed}: ${list[0].message}`,
  );
  assert.equal(
    failures.size,
    0,
    `${report.length} kinds of difference after ${checks} checks\n\n${report.join("\n\n")}`,
  );
  return checks;
};

const startingDoc = (random) => (random.chance(0.2) ? sample : randomDoc(schema, random));

const plain = (value) => JSON.parse(JSON.stringify(value));
/** Steps in the form the original library writes them. */
const normalised = (steps) => plain(steps.map((step) => Step.fromJSON(schema, step)));

test("the v1 showcase document survives unchanged", () => {
  assert.deepEqual(engineDoc(createEngine(sample)), plain(sample));
});

test("missing attributes get their defaults, as in the original library", () => {
  const text = (marks) => ({ type: "text", text: "words", marks });
  const doc = {
    type: "doc",
    content: [
      { type: "heading", content: [text([{ type: "link", attrs: { href: "https://a.b" } }, { type: "highlight" }])] },
      { type: "taskList", content: [{ type: "taskItem", content: [{ type: "paragraph" }] }] },
      { type: "image", attrs: { src: "a.png" } },
    ],
  };
  assert.deepEqual(engineDoc(createEngine(doc)), plain(schema.nodeFromJSON(doc)));
});

const nested = (levels) => {
  let list = { type: "paragraph" };
  for (let i = 0; i < levels; i++) {
    list = { type: "bulletList", content: [{ type: "listItem", content: [{ type: "paragraph" }, list] }] };
  }
  return { type: "doc", content: [list] };
};

test("deeply nested documents open, and absurd ones are refused without a crash", () => {
  const doc = nested(200);
  assert.deepEqual(engineDoc(createEngine(doc)), plain(schema.nodeFromJSON(doc)));
  assert.throws(() => createEngine(nested(1000)), /nested too deeply/);
  assert.deepEqual(engineDoc(createEngine(sample)), plain(sample));
});

for (const operation of operationNames) {
  test(`steps: ${operation}`, (t) => {
    const checks = compare(EDITS / PER_DOCUMENT / 4, (random, check) => {
      let doc = startingDoc(random);
      const engine = createEngine(doc);
      for (let i = 0; i < PER_DOCUMENT; i++) {
        // Other edits in between give this one more varied documents to work on.
        const { name, tr } = randomEdit(doc, schema, random, random.chance(0.6) ? operation : undefined);
        if (!tr.docChanged) continue;
        check(name);
        engine.apply(stepsJson(tr.steps), 0, 0, i * 1000, false);
        doc = tr.doc;
        assert.equal(engine.size, doc.content.size);
        assert.deepEqual(engineDoc(engine), plain(doc));
      }
    });
    t.diagnostic(`${checks} edits`);
  });
}

const wrapped = (slice) => schema.topNodeType.create(null, slice.content);

/**
 * The engine has to refuse these without crashing, whatever the original does with them. Rust text cannot
 * hold half an emoji, and a reversed range means nothing. The browser never makes either.
 */
const malformed = ({ from, to, gapFrom = from, gapTo = to, pos, slice, insert }, doc) =>
  from > gapFrom ||
  gapFrom > gapTo ||
  gapTo > to ||
  (insert <= slice?.size && splitsPair(wrapped(slice).resolve(insert + slice.openStart))) ||
  [from, to, gapFrom, gapTo, pos].some((at) => at <= doc.content.size && splitsPair(doc.resolve(at)));

test("accepts and refuses the same steps", (t) => {
  const count = { accepted: 0, refused: 0, malformed: 0 };
  compare(EDITS / PER_DOCUMENT, (random, check) => {
    let doc = startingDoc(random);
    const engine = createEngine(doc);
    for (let i = 0; i < PER_DOCUMENT; i++) {
      const step = randomRawStep(doc, schema, random);
      let expected = null;
      try {
        expected = step.apply(doc).doc;
        expected?.check();
      } catch {
        expected = null;
      }
      const bad = malformed(step, doc);
      if (bad) expected = null;
      const outcome = bad ? "malformed" : expected ? "accepted" : "refused";
      count[outcome]++;
      check(`${outcome} ${step.constructor.name}`);
      let applied = true;
      try {
        engine.apply(stepsJson([step]), 0, 0, i * 1000, false);
      } catch (error) {
        assert.ok(!(error instanceof WebAssembly.RuntimeError), `crashed on ${JSON.stringify(step)}`);
        applied = false;
      }
      assert.equal(applied, Boolean(expected), JSON.stringify(step));
      doc = expected ?? doc;
      assert.deepEqual(engineDoc(engine), plain(doc));
    }
  });
  t.diagnostic(JSON.stringify(count));
});

const runCommand = (state, command) => {
  let steps = [];
  command(state, (tr) => {
    steps = tr.steps;
  });
  return plain(steps);
};
const stepsOf = (change) => (change ? normalised(JSON.parse(change).steps) : []);

test("commands give the same steps", (t) => {
  const checks = compare(EDITS / PER_DOCUMENT, (random, check) => {
    let doc = startingDoc(random);
    for (let i = 0; i < PER_DOCUMENT; i++) {
      doc = randomEdit(doc, schema, random).tr.doc;
      const engine = createEngine(doc);
      const [from, to] = randomRange(doc, random);
      const state = EditorState.create({ doc, selection: TextSelection.create(doc, from, to) });
      if (from < to) {
        const mark = randomMark(schema, random);
        check(`toggle ${mark.type.name}`);
        const change = engine.toggleMark(to, from, JSON.stringify(mark), 0);
        assert.deepEqual(stepsOf(change), runCommand(state, toggleMark(mark.type, mark.attrs)));
      }
      const [name, attrs] = random.pick([
        ["heading", { level: 2 }],
        ["paragraph", null],
        ["codeBlock", null],
      ]);
      check(`turn into ${name}`);
      const fresh = createEngine(doc);
      const change = fresh.setBlockType(from, to, name, JSON.stringify(attrs), 0);
      assert.deepEqual(stepsOf(change), runCommand(state, setBlockType(schema.nodes[name], attrs)));
    }
  });
  t.diagnostic(`${checks} commands`);
});

test("undo and redo give the same documents", (t) => {
  const checks = compare(EDITS / PER_DOCUMENT, (random, check) => {
    const doc = startingDoc(random);
    const engine = createEngine(doc);
    let state = EditorState.create({ doc, plugins: [history()] });
    let time = 1000;
    let edited = false;
    const current = () => [state.selection.anchor, state.selection.head];
    for (let i = 0; i < PER_DOCUMENT * 2; i++) {
      if (random.chance(0.35)) {
        const back = random.chance(0.6);
        check(back ? "undo" : "redo");
        const change = back ? engine.undo(...current()) : engine.redo(...current());
        const done = (back ? undo : redo)(state, (tr) => {
          state = state.apply(tr);
        });
        assert.equal(Boolean(change), done);
        if (back && change && edited)
          assert.deepEqual(JSON.parse(change).selection, { anchor: current()[0], head: current()[1] });
        edited = false;
      } else {
        time += random.pick([10, 200, 700]);
        const { name, tr: edit } = randomEdit(state.doc, schema, random, random.chance(0.5) ? "type" : undefined);
        if (!edit.docChanged) continue;
        check(`edit: ${name}`);
        engine.apply(stepsJson(edit.steps), ...current(), time, false);
        const tr = state.tr.setTime(time);
        for (const step of edit.steps) tr.step(step);
        state = state.apply(tr);
        edited = true;
      }
      assert.deepEqual(engineDoc(engine), plain(state.doc));
    }
  });
  t.diagnostic(`${checks} edits, undos and redos`);
});
