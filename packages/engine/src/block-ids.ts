import { Fragment, type Node } from "prosemirror-model";
import { type EditorState, Plugin, type Transaction } from "prosemirror-state";
import type { StepMap } from "prosemirror-transform";

const ALPHABET = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz_-";

/** 72 random bits, so that ids made on different computers do not meet. */
export const createId = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(12)), (byte) => ALPHABET[byte % 64]).join("");

const declaresId = (node: Node) => node.type.spec.attrs?.id !== undefined;
/** List items and the like: blocks that only exist inside their list. */
export const isItem = (node: Node) => declaresId(node) && !node.type.isInGroup("block");

/** The first paragraph of a list item is the text of that item, and not a block of its own. */
export const isBlock = (node: Node, parent: Node | null, index: number) =>
  declaresId(node) && !(index === 0 && parent && isItem(parent));

/** Gives every block an id of its own. Used when a document is opened. */
export const withBlockIds = (doc: Node): Node => {
  const seen = new Set<string>();
  const visit = (node: Node, parent: Node | null, index: number): Node => {
    const children: Node[] = [];
    node.forEach((child, _, index) => children.push(visit(child, node, index)));
    const content = children.every((child, i) => child === node.child(i)) ? node.content : Fragment.from(children);
    if (!declaresId(node)) return node.copy(content);

    let { id } = node.attrs;
    if (!isBlock(node, parent, index)) id = null;
    else if (!id || seen.has(id)) id = createId();
    if (id) seen.add(id);
    return id === node.attrs.id ? node.copy(content) : node.type.create({ ...node.attrs, id }, content, node.marks);
  };
  return visit(doc, null, 0);
};

const isEmpty = (node: Node): boolean =>
  node.isTextblock ? node.content.size === 0 : node.childCount === 1 && isEmpty(node.child(0));

/** The parts of the new document that the transactions changed. A deletion leaves an empty range. */
const changedRanges = (transactions: readonly Transaction[]) => {
  const maps: StepMap[] = transactions.flatMap((tr) => tr.mapping.maps);
  const ranges: { from: number; to: number }[] = [];
  maps.forEach((map, i) => {
    map.forEach((_oldStart, _oldEnd, start, end) => {
      let [from, to] = [start, end];
      for (const later of maps.slice(i + 1)) [from, to] = [later.map(from, -1), later.map(to, 1)];
      ranges.push({ from, to });
    });
  });
  return ranges;
};

/** Finds the block that was at this place before, so that a block keeps its id when it changes type. */
const formerId = (transactions: readonly Transaction[], before: EditorState, pos: number) => {
  let old = pos;
  for (const tr of [...transactions].reverse()) old = tr.mapping.invert().map(old, -1);
  const $old = before.doc.resolve(Math.min(old, before.doc.content.size));
  for (let depth = $old.depth; depth > 0; depth--) {
    if (isBlock($old.node(depth), $old.node(depth - 1), $old.index(depth - 1))) return $old.node(depth).attrs.id;
  }
  return null;
};

/** Keeps the promise that every block has one id, and that it stays with the block. */
export const blockIds = () =>
  new Plugin({
    appendTransaction(transactions, before, { doc, tr }) {
      if (!transactions.some((tr) => tr.docChanged)) return null;

      // Blocks that start in or right after a change are new, or have a new parent. Typing inside a
      // block touches none, and ends here.
      const touched = new Map<number, { node: Node; block: boolean }>();
      for (const { from, to } of changedRanges(transactions)) {
        doc.nodesBetween(from, Math.min(to + 1, doc.content.size), (node, pos, parent, index) => {
          if (pos >= from && declaresId(node)) touched.set(pos, { node, block: isBlock(node, parent, index) });
          return !node.isTextblock;
        });
      }
      if (touched.size === 0) return null;

      const holders = new Map<string, Map<number, Node>>();
      const hold = (id: string, pos: number, node: Node) =>
        holders.set(id, (holders.get(id) ?? new Map<number, Node>()).set(pos, node));
      doc.descendants((node, pos) => {
        if (node.attrs.id) hold(node.attrs.id, pos, node);
        return !node.isTextblock;
      });
      const setId = (pos: number, node: Node, from: string | null, to: string | null) => {
        tr.setNodeAttribute(pos, "id", to);
        if (from) holders.get(from)?.delete(pos);
        if (to) hold(to, pos, node);
      };

      for (const [pos, { node, block }] of touched) {
        let id: string | null = node.attrs.id;
        if (!block) {
          if (id && holders.get(id)?.has(pos)) setId(pos, node, id, null);
          continue;
        }
        const text = isItem(node) ? node.firstChild : null;
        if (text?.attrs.id) {
          // A block that became a list item hands its id to the item.
          setId(pos + 1, text, text.attrs.id, null);
          if (!id) {
            id = text.attrs.id;
            setId(pos, node, null, id);
          }
        }
        if (!id) {
          const former = formerId(transactions, before, pos + 1);
          setId(pos, node, null, former && !holders.get(former)?.size ? former : createId());
          continue;
        }
        for (const [otherPos, other] of holders.get(id) ?? []) {
          if (otherPos === pos) continue;
          // Enter at the start of a line leaves an empty block above. The text keeps its id.
          if (otherPos < pos && isEmpty(other) && !isEmpty(node)) setId(otherPos, other, id, createId());
          else {
            setId(pos, node, id, createId());
            break;
          }
        }
      }
      return tr.docChanged ? tr : null;
    },
  });
