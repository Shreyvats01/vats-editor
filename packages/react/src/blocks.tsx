import { alone, documentSchema } from "@vats-editor/engine";
import {
  Heading1,
  Heading2,
  Heading3,
  ImagePlus,
  List,
  ListOrdered,
  ListTodo,
  type LucideIcon,
  MessageSquareText,
  Minus,
  Sigma,
  SquareCode,
  SquarePlay,
  TextQuote,
  Type,
} from "lucide-react";
import type { Node, NodeType } from "prosemirror-model";
import { NodeSelection, Selection, TextSelection } from "prosemirror-state";
import type { EditorView } from "prosemirror-view";
import type { EditorContext } from "./context";
import { chooseImages } from "./plugins/uploads";

const { nodes } = documentSchema;

export interface BlockChoice {
  id: string;
  title: string;
  group: string;
  icon: LucideIcon;
  /** Other words people may look for. */
  keywords: string[];
  /** What to type for it instead. */
  typed?: string;
  keys?: string;
  /** Text can turn into this type of block. */
  turnInto?: { type: NodeType; attrs?: Record<string, unknown> };
  /** What `blockKinds` calls it. */
  kind?: string;
  /** Runs once the slash and the words after it are gone. */
  insert?: (context: EditorContext) => void;
}

/** Puts a block where the cursor is: in place of an empty line, and otherwise below. */
export const insertBlock = (view: EditorView, node: Node) => {
  const { state } = view;
  const { $from } = state.selection;
  const { tr } = state;
  let pos = $from.pos;
  if ($from.parent.isTextblock) {
    const outer = $from.node(-1);
    const index = $from.index(-1);
    const isEmpty = $from.parent.content.size === 0 && outer.canReplaceWith(index, index, node.type);
    pos = isEmpty ? $from.before() : $from.after();
  } else if ($from.depth === 0 || !state.selection.empty) pos = state.selection.to;
  tr.insert(pos, node);
  // There is always a line to go on writing in.
  const after = pos + node.nodeSize;
  if (!tr.doc.resolve(after).nodeAfter?.isTextblock) tr.insert(after, nodes.paragraph.create());
  tr.setSelection(TextSelection.near(tr.doc.resolve(after + 1)));
  view.dispatch(alone(tr.scrollIntoView()));
  view.focus();
};

export const insertMath = (view: EditorView, latex: string, pos: number | null) => {
  const { tr } = view.state;
  if (pos !== null) {
    if (latex) tr.setNodeAttribute(pos, "latex", latex);
    else tr.delete(pos, pos + 1);
  } else if (latex) tr.replaceSelectionWith(nodes.math.create({ latex }), false);
  if (latex) {
    const after = tr.selection instanceof NodeSelection ? tr.selection.to : tr.selection.head;
    tr.setSelection(Selection.near(tr.doc.resolve(after)));
  }
  view.dispatch(alone(tr.scrollIntoView()));
};

export const blockChoices: BlockChoice[] = [
  {
    id: "text",
    title: "Text",
    group: "Text",
    icon: Type,
    keywords: ["paragraph", "plain", "p"],
    keys: "Mod-Alt-0",
    turnInto: { type: nodes.paragraph },
    kind: "paragraph",
  },
  ...([Heading1, Heading2, Heading3] as const).map((icon, index) => ({
    id: `heading-${index + 1}`,
    title: `Heading ${index + 1}`,
    group: "Text",
    icon,
    keywords: [
      ["title", "big", "large"],
      ["subtitle", "medium"],
      ["subtitle", "small"],
    ][index] as string[],
    typed: "#".repeat(index + 1),
    keys: `Mod-Alt-${index + 1}`,
    turnInto: { type: nodes.heading, attrs: { level: index + 1 } },
    kind: `heading ${index + 1}`,
  })),
  {
    id: "todo",
    title: "To-do list",
    group: "Lists",
    icon: ListTodo,
    keywords: ["task", "check", "checkbox", "todo", "list"],
    typed: "[]",
    keys: "Mod-Shift-9",
    turnInto: { type: nodes.taskList },
    kind: "taskItem",
  },
  {
    id: "bullets",
    title: "Bulleted list",
    group: "Lists",
    icon: List,
    keywords: ["unordered", "point", "ul", "bullet"],
    typed: "-",
    keys: "Mod-Shift-8",
    turnInto: { type: nodes.bulletList },
    kind: "listItem",
  },
  {
    id: "numbers",
    title: "Numbered list",
    group: "Lists",
    icon: ListOrdered,
    keywords: ["ordered", "ol", "steps", "1."],
    typed: "1.",
    keys: "Mod-Shift-7",
    turnInto: { type: nodes.orderedList },
    kind: "orderedItem",
  },
  {
    id: "quote",
    title: "Quote",
    group: "Blocks",
    icon: TextQuote,
    keywords: ["blockquote", "citation"],
    typed: ">",
    keys: "Mod-Shift-b",
    turnInto: { type: nodes.blockquote },
    kind: "blockquote",
  },
  {
    id: "code",
    title: "Code",
    group: "Blocks",
    icon: SquareCode,
    keywords: ["codeblock", "snippet", "program", "pre"],
    typed: "```",
    keys: "Mod-Alt-c",
    turnInto: { type: nodes.codeBlock },
    kind: "codeBlock",
  },
  {
    id: "divider",
    title: "Divider",
    group: "Blocks",
    icon: Minus,
    keywords: ["line", "rule", "separator", "hr"],
    typed: "---",
    insert: ({ view }) => insertBlock(view, nodes.horizontalRule.create()),
  },
  {
    id: "equation",
    title: "Equation",
    group: "Blocks",
    icon: Sigma,
    keywords: ["math", "latex", "formula", "katex"],
    insert: (context) => context.open({ kind: "equation", pos: null }),
  },
  {
    id: "image",
    title: "Image",
    group: "Media",
    icon: ImagePlus,
    keywords: ["photo", "picture", "media", "upload", "screenshot"],
    insert: ({ view, uploads }) => chooseImages((files) => uploads.add(files, view.state.selection.from)),
  },
  {
    id: "youtube",
    title: "YouTube video",
    group: "Media",
    icon: SquarePlay,
    keywords: ["video", "embed", "film", "movie"],
    insert: (context) => context.open({ kind: "embed", type: "youtube" }),
  },
  {
    id: "post",
    title: "Post on X",
    group: "Media",
    icon: MessageSquareText,
    keywords: ["twitter", "tweet", "embed", "social", "x"],
    insert: (context) => context.open({ kind: "embed", type: "twitter" }),
  },
];

/** How well a choice fits what was typed. Lower is better, and nothing means not at all. */
const rank = ({ title, keywords }: BlockChoice, query: string) => {
  const name = title.toLowerCase();
  const compact = (text: string) => text.replace(/[\s-]+/g, "");
  if (name.startsWith(query) || compact(name).startsWith(compact(query))) return 0;
  if (name.split(/[\s-]+/).some((word) => word.startsWith(query))) return 1;
  if (keywords.some((word) => word.startsWith(compact(query)))) return 2;
  if (query.length > 2 && [name, ...keywords].some((word) => word.includes(query))) return 3;
  return null;
};

export const searchBlocks = (choices: BlockChoice[], query: string): BlockChoice[] => {
  const wanted = query.trim().toLowerCase();
  if (!wanted) return choices;
  return choices
    .flatMap((choice, index) => {
      const place = rank(choice, wanted);
      return place === null ? [] : [{ choice, place, index }];
    })
    .sort((a, b) => a.place - b.place || a.index - b.index)
    .map(({ choice }) => choice);
};

export const runChoice = (context: EditorContext, choice: BlockChoice) => {
  const { type, attrs } = choice.turnInto ?? {};
  if (type) {
    context.editor.turnInto(type, attrs);
    context.view.focus();
  } else choice.insert?.(context);
};

const RECENT = "vats-recent-blocks";
/** The blocks somebody used last, kept in their browser. */
export const recentIds = (): string[] => {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(RECENT) ?? "[]");
    return Array.isArray(saved) ? saved.filter((id) => typeof id === "string") : [];
  } catch {
    return [];
  }
};
export const rememberBlock = (id: string) => {
  try {
    localStorage.setItem(RECENT, JSON.stringify([id, ...recentIds().filter((other) => other !== id)].slice(0, 3)));
  } catch {
    // Without storage there are no recent blocks, and nothing else changes.
  }
};
