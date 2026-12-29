import type { Mark, Node } from "prosemirror-model";

/**
 * The colors for text and highlights, saved by name. Every name is also a color in CSS, so exported pages
 * look about right anywhere. The editor itself has shades for light and dark that can be read well.
 */
export const COLORS = ["gray", "brown", "orange", "yellow", "green", "blue", "purple", "pink", "red"] as const;
export type Color = (typeof COLORS)[number];

/** Version 1 saved these shades, which only suit a light page, and the names of its own style sheet. */
const VERSION_1: Record<string, Color> = {
  "#9333ea": "purple",
  "#e00000": "red",
  "#eab308": "yellow",
  "#2563eb": "blue",
  "#008a00": "green",
  "#ffa500": "orange",
  "#ba4081": "pink",
  "#a8a29e": "gray",
};
const byName = (color: string) => {
  const name = /^var\(--novel-(?:highlight-)?([a-z]+)\)$/.exec(color)?.[1];
  if (!name) return color;
  // The default color of version 1 is no color at all.
  return COLORS.find((color) => color === name) ?? null;
};

const upgraded = (marks: readonly Mark[]) =>
  marks.flatMap((mark) => {
    const color: unknown = mark.attrs.color;
    if (typeof color !== "string") return mark;
    const current = VERSION_1[color.toLowerCase()] ?? byName(color);
    if (current === color) return mark;
    return current ? mark.type.create({ ...mark.attrs, color: current }) : [];
  });

/** Gives the colors of a document from version 1 their current names. */
export const withColorNames = (node: Node): Node => {
  if (node.isInline) {
    const marks = upgraded(node.marks);
    return marks.every((mark, i) => mark === node.marks[i]) && marks.length === node.marks.length
      ? node
      : node.mark(marks);
  }
  const children: Node[] = [];
  node.forEach((child) => children.push(withColorNames(child)));
  if (children.every((child, i) => child === node.child(i))) return node;
  // Neighbors can now have the same marks, which `create` makes one text again.
  return node.type.create(node.attrs, children, node.marks);
};
