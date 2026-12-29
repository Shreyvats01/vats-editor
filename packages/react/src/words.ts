import type { Node } from "prosemirror-model";

export interface Counts {
  words: number;
  characters: number;
}

const WORD = /[\p{L}\p{N}\p{M}]+(?:['’.,_-][\p{L}\p{N}\p{M}]+)*/gu;
/** Chinese, Japanese, Thai and others put no spaces between words. */
const WITHOUT_SPACES =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}]/u;
let segmenter: Intl.Segmenter | null = null;

const wordsIn = (text: string) => {
  if (!WITHOUT_SPACES.test(text) || typeof Intl.Segmenter !== "function") return text.match(WORD)?.length ?? 0;
  segmenter ??= new Intl.Segmenter(undefined, { granularity: "word" });
  let words = 0;
  for (const { isWordLike } of segmenter.segment(text)) if (isWordLike) words++;
  return words;
};

/** Blocks that did not change keep their count, so a long page is not read again on every key. */
const known = new WeakMap<Node, Counts>();

export const countWords = (node: Node): Counts => {
  const before = known.get(node);
  if (before) return before;
  const counts = { words: 0, characters: 0 };
  if (node.isTextblock) {
    const text = node.textBetween(0, node.content.size, " ", " ");
    counts.words = wordsIn(text);
    counts.characters = [...text].length;
  } else
    node.forEach((child) => {
      const { words, characters } = countWords(child);
      counts.words += words;
      counts.characters += characters;
    });
  known.set(node, counts);
  return counts;
};
