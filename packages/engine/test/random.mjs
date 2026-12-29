import { Fragment, Slice } from "prosemirror-model";
import {
  AddMarkStep,
  AttrStep,
  RemoveMarkStep,
  ReplaceAroundStep,
  ReplaceStep,
  Step,
  Transform,
  canJoin,
  canSplit,
  findWrapping,
  liftTarget,
} from "prosemirror-transform";

/** A small seeded generator, so that every failure can be repeated. */
export const createRandom = (seed) => {
  let state = seed >>> 0;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const below = (limit) => Math.floor(next() * limit);
  return { next, below, pick: (list) => list[below(list.length)], chance: (odds) => next() < odds };
};

const WORDS = [
  ...["a", " ", "word", "two words", "  spaced  ", "x\ny", "\t", "1.0"],
  // One, two and four bytes per character, joined emoji, combining marks and right-to-left text.
  ...["é", "日本語", "한국어", "😀", "👩‍👩‍👧‍👦", "🇮🇳", "e\u0301", "नमस्ते", "שלום", "\u00a0", "\ufeff"],
];

const ATTRS = {
  heading: (random) => ({ level: 1 + random.below(3) }),
  codeBlock: (random) => ({ language: random.pick([null, "json", "ts"]) }),
  image: (random) => ({ src: "a.png", alt: random.pick([null, "alt 日本"]), width: random.pick([null, 300, "50%"]) }),
  orderedList: (random) => ({ start: 1 + random.below(3) }),
  taskItem: (random) => ({ checked: random.chance(0.5) }),
  math: () => ({ latex: "e=mc^2" }),
  twitter: () => ({ src: "https://x.com/a/status/1" }),
};
const attrsFor = (type, random) => ATTRS[type.name]?.(random) ?? null;

export const randomMark = (schema, random) => {
  const type = random.pick(Object.values(schema.marks));
  const attrs = {
    link: { href: random.pick(["https://a.b", "https://c.d"]) },
    highlight: { color: random.pick(["red", "blue"]) },
    textStyle: { color: "#111" },
  };
  return type.create(attrs[type.name]);
};

const randomText = (schema, random) => {
  const marks = random.chance(0.4) ? randomMark(schema, random).addToSet([]) : [];
  return schema.text(random.pick(WORDS), marks);
};

/** Positions inside the text of the document, never between the two halves of an emoji. */
const textPosition = (doc, random) => {
  for (let attempt = 0; attempt < 20; attempt++) {
    const $pos = doc.resolve(random.below(doc.content.size + 1));
    if ($pos.parent.inlineContent && !splitsPair($pos)) return $pos.pos;
  }
  return anyPosition(doc, random);
};
export const splitsPair = ($pos) => $pos.textOffset > 0 && /^[\udc00-\udfff]/.test($pos.nodeAfter?.text ?? "");
const anyPosition = (doc, random) => {
  for (;;) {
    const pos = random.below(doc.content.size + 1);
    if (!splitsPair(doc.resolve(pos))) return pos;
  }
};
const range = (doc, random, position = textPosition) => {
  const start = position(doc, random);
  if (random.chance(0.5)) {
    const near = Math.min(doc.content.size, start + random.below(12));
    if (!splitsPair(doc.resolve(near))) return [start, near];
  }
  return [start, position(doc, random)].sort((a, b) => a - b);
};
export const randomRange = range;

const randomBlock = (schema, random) => {
  const type = random.pick(Object.values(schema.nodes).filter((type) => type.isBlock && type !== schema.topNodeType));
  const content = type.inlineContent && !type.spec.code ? [randomText(schema, random)] : undefined;
  return type.createAndFill(attrsFor(type, random), content) ?? schema.nodes.paragraph.create();
};

const OPERATIONS = {
  type: (tr, random, schema) => tr.replaceWith(textPosition(tr.doc, random), undefined, randomText(schema, random)),
  typeOver: (tr, random, schema) => tr.replaceWith(...range(tr.doc, random), randomText(schema, random)),
  delete: (tr, random) => tr.delete(...range(tr.doc, random)),
  deleteRange: (tr, random) => tr.deleteRange(...range(tr.doc, random, anyPosition)),
  paste: (tr, random) => tr.replaceRange(...range(tr.doc, random), tr.doc.slice(...range(tr.doc, random, anyPosition))),
  replace: (tr, random) =>
    tr.replace(...range(tr.doc, random, anyPosition), tr.doc.slice(...range(tr.doc, random, anyPosition))),
  insertBlock: (tr, random, schema) => tr.replaceRangeWith(...range(tr.doc, random), randomBlock(schema, random)),
  split: (tr, random) => {
    const pos = textPosition(tr.doc, random);
    const depth = 1 + random.below(3);
    if (canSplit(tr.doc, pos, depth)) tr.split(pos, depth);
  },
  join: (tr, random) => {
    const pos = anyPosition(tr.doc, random);
    if (canJoin(tr.doc, pos)) tr.join(pos);
  },
  wrap: (tr, random, schema) => {
    const [from, to] = range(tr.doc, random);
    const blocks = tr.doc.resolve(from).blockRange(tr.doc.resolve(to));
    const type = random.pick([schema.nodes.blockquote, schema.nodes.bulletList, schema.nodes.taskList]);
    const wrapping = blocks && findWrapping(blocks, type);
    if (wrapping) tr.wrap(blocks, wrapping);
  },
  lift: (tr, random) => {
    const [from, to] = range(tr.doc, random);
    const blocks = tr.doc.resolve(from).blockRange(tr.doc.resolve(to));
    const target = blocks && liftTarget(blocks);
    if (target != null) tr.lift(blocks, target);
  },
  blockType: (tr, random, schema) => {
    const type = random.pick([schema.nodes.paragraph, schema.nodes.heading, schema.nodes.codeBlock]);
    tr.setBlockType(...range(tr.doc, random), type, attrsFor(type, random));
  },
  addMark: (tr, random, schema) => tr.addMark(...range(tr.doc, random), randomMark(schema, random)),
  removeMark: (tr, random, schema) =>
    tr.removeMark(...range(tr.doc, random), random.pick([null, randomMark(schema, random)])),
  attribute: (tr, random) => {
    const nodes = [];
    tr.doc.descendants((node, pos) => void (Object.keys(node.attrs).length && nodes.push([node, pos])));
    if (!nodes.length) return;
    const [node, pos] = random.pick(nodes);
    for (const [name, value] of Object.entries(attrsFor(node.type, random) ?? {}))
      tr.setNodeAttribute(pos, name, value);
  },
  nodeMark: (tr, random, schema) => {
    const leaves = [];
    tr.doc.descendants((node, pos) => void (node.isInline && !node.isText && leaves.push([node, pos])));
    if (!leaves.length) {
      const leaf = random.pick([schema.nodes.math.create({ latex: "x" }), schema.nodes.hardBreak.create()]);
      return tr.replaceWith(textPosition(tr.doc, random), undefined, leaf);
    }
    const [node, pos] = random.pick(leaves);
    if (node.marks.length && random.chance(0.4)) tr.removeNodeMark(pos, random.pick(node.marks));
    else tr.addNodeMark(pos, randomMark(schema, random));
  },
  move: (tr, random) => {
    const { doc } = tr;
    const index = random.below(doc.childCount);
    let from = 0;
    for (let i = 0; i < index; i++) from += doc.child(i).nodeSize;
    const node = doc.child(index);
    if (doc.childCount < 2) return;
    tr.delete(from, from + node.nodeSize);
    tr.insert(random.pick([0, tr.doc.content.size]), node);
  },
};
export const operationNames = Object.keys(OPERATIONS);

/** One edit made by the original library, as steps. */
export const randomEdit = (doc, schema, random, name = random.pick(operationNames)) => {
  const tr = new Transform(doc);
  try {
    OPERATIONS[name](tr, random, schema);
  } catch {
    // The original library refuses some of these edits too. The steps it took before that are fine.
  }
  return { name, tr };
};

/** A step that may or may not make sense for the document. */
export const randomRawStep = (doc, schema, random) => {
  const position = () =>
    random.chance(0.05) ? doc.content.size + 1 + random.below(3) : random.below(doc.content.size + 1);
  const sorted = (count) => {
    const list = Array.from({ length: count }, position);
    return random.chance(0.95) ? list.sort((a, b) => a - b) : list;
  };
  const slice = random.pick([
    () => Slice.empty,
    () => doc.slice(...range(doc, random, anyPosition)),
    () => new Slice(Fragment.from(randomBlock(schema, random)), random.below(3), random.below(3)),
  ])();
  const step = random.pick([
    () => new ReplaceStep(...sorted(2), slice, random.chance(0.2)),
    () => new ReplaceStep(...sorted(2), slice),
    () => {
      const [from, gapFrom, gapTo, to] = sorted(4);
      return new ReplaceAroundStep(from, to, gapFrom, gapTo, slice, random.below(3), random.chance(0.5));
    },
    () => new AddMarkStep(...sorted(2), randomMark(schema, random)),
    () => new RemoveMarkStep(...sorted(2), randomMark(schema, random)),
    () => new AttrStep(position(), random.pick(["level", "checked", "src"]), random.pick([null, 1, true, "x"])),
  ])();
  // What travels to the engine is the JSON, which can say less than the step in memory.
  return Step.fromJSON(schema, JSON.parse(JSON.stringify(step)));
};

export const randomDoc = (schema, random) => {
  const tr = new Transform(schema.topNodeType.createAndFill());
  for (let i = 0; i < 6; i++) {
    try {
      tr.insert(tr.doc.content.size, randomBlock(schema, random));
    } catch {
      // Not every block can stand at the top level.
    }
  }
  return tr.doc;
};
