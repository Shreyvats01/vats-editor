import { alone, documentSchema, safeUrl } from "@vats-editor/engine";
import { Fragment, type Node, type ResolvedPos, Slice } from "prosemirror-model";
import { type EditorState, Plugin, TextSelection } from "prosemirror-state";
import type { EditorView } from "prosemirror-view";
import { embedFor } from "../embeds";

const { link } = documentSchema.marks;

const ADDRESS = /(?:https?:\/\/|www\.)[^\s<>"'`]+/gi;

/** Without the punctuation that belongs to the sentence around it. */
const trimmed = (address: string) => {
  let end = address.length;
  while (end > 0) {
    const last = address.charAt(end - 1);
    const text = address.slice(0, end);
    const opens = text.split("(").length;
    const closes = text.split(")").length;
    if (/[.,;:!?'"*_~\]}]/.test(last) || (last === ")" && closes > opens)) end--;
    else break;
  }
  return address.slice(0, end);
};

const hrefOf = (address: string) => (/^www\./i.test(address) ? `https://${address}` : address);

/** The addresses in a text, as `[start, end, href]`. */
export const findAddresses = (text: string): [number, number, string][] =>
  [...text.matchAll(ADDRESS)].flatMap((match) => {
    const address = trimmed(match[0]);
    const isWhole = /^(https?:\/\/[^\s/.]+|www\.[^\s/.]+\.[^\s/.])/i.test(address);
    return isWhole ? [[match.index, match.index + address.length, hrefOf(address)] as [number, number, string]] : [];
  });

/** What somebody may have meant by what they typed into a link form. */
export const toHref = (typed: string): string | null => {
  const text = typed.trim();
  if (!text) return null;
  if (/^[^\s@/:]+@[^\s@/:]+\.[^\s@/:]+$/.test(text)) return `mailto:${text}`;
  const hasScheme = /^([a-z][a-z\d+.-]*:|[/#?])/i.test(text) && !/^[^\s/:]+:\d+(\/|$)/.test(text);
  if (hasScheme) return safeUrl(text);
  // A name without a dot is more likely a mistake than a computer.
  const host = text.split(/[/?#]/)[0] ?? "";
  return !/\s/.test(host) && /[^.]\.[^.]|^localhost(:|$)|:\d+$/.test(host) ? safeUrl(`https://${text}`) : null;
};

export interface LinkRange {
  from: number;
  to: number;
  href: string;
}

/** The whole link around a position, also where only a part of it is bold. */
export const linkAt = ($pos: ResolvedPos): LinkRange | null => {
  const { parent } = $pos;
  if (!parent.inlineContent) return null;
  const at = (index: number) =>
    index >= 0 && index < parent.childCount ? link.isInSet(parent.child(index).marks) : null;
  let index = $pos.index();
  let mark = at(index);
  if (!mark && $pos.textOffset === 0) mark = at(--index);
  if (!mark) return null;
  let first = index;
  let last = index;
  while (at(first - 1)?.eq(mark)) first--;
  while (at(last + 1)?.eq(mark)) last++;
  const from = $pos.posAtIndex(first);
  return { from, to: $pos.posAtIndex(last + 1), href: String(mark.attrs.href ?? "") };
};

const withLinks = (text: string): Node[] => {
  const nodes: Node[] = [];
  let done = 0;
  const add = (part: string, href?: string) => {
    if (part) nodes.push(documentSchema.text(part, href ? [link.create({ href })] : []));
  };
  for (const [start, end, href] of findAddresses(text)) {
    add(text.slice(done, start));
    add(text.slice(start, end), href);
    done = end;
  }
  add(text.slice(done));
  return nodes;
};

/** Addresses become links once the word is finished. */
const linkTyped = (state: EditorState) => {
  const { $from, empty } = state.selection;
  if (!empty || !$from.parent.inlineContent || !$from.parent.type.allowsMarkType(link)) return null;
  const text = $from.parent.textBetween(0, $from.parentOffset, undefined, "\ufffc");
  const word = /\S+$/.exec(text)?.[0] ?? "";
  const found = findAddresses(word).at(-1);
  if (!found) return null;
  const start = $from.pos - word.length;
  const [from, to] = [start + found[0], start + found[1]];
  if (state.doc.rangeHasMark(from, to, link) || state.doc.rangeHasMark(from, to, documentSchema.marks.code))
    return null;
  return state.tr.addMark(from, to, link.create({ href: found[2] })).removeStoredMark(link);
};

const pasteAddress = (view: EditorView, text: string) => {
  const { state } = view;
  const { selection } = state;
  const [found] = findAddresses(text);
  const isOnly = found && found[0] === 0 && found[1] === text.length;
  // Over selected words, an address becomes their link.
  if (isOnly && selection instanceof TextSelection && !selection.empty && selection.$from.sameParent(selection.$to)) {
    const { from, to } = selection;
    view.dispatch(state.tr.addMark(from, to, link.create({ href: found[2] })).setMeta("paste", true));
    return true;
  }
  // Alone on an empty line, a post or video shows itself.
  const { $from } = selection;
  const embed = isOnly && selection.empty && $from.parent.content.size === 0 ? embedFor(text) : null;
  if (embed && $from.node(-1).canReplaceWith($from.index(-1), $from.indexAfter(-1), embed.type)) {
    const tr = state.tr.insert($from.before(), embed);
    view.dispatch(tr.setMeta("paste", true).scrollIntoView());
    return true;
  }
  if (!found || text.includes("\n")) return false;
  const slice = new Slice(Fragment.from(withLinks(text)), 0, 0);
  view.dispatch(state.tr.replaceSelection(slice).removeStoredMark(link).setMeta("paste", true).scrollIntoView());
  return true;
};

export const links = () =>
  new Plugin({
    props: {
      handleTextInput(view, _from, _to, text) {
        if (!/^\s$/.test(text)) return false;
        const tr = linkTyped(view.state);
        if (tr) view.dispatch(alone(tr));
        // The space itself is typed as usual.
        return false;
      },
      handleKeyDown(view, event) {
        if (event.key === "Enter" && !event.isComposing) {
          const tr = linkTyped(view.state);
          if (tr) view.dispatch(alone(tr));
        }
        return false;
      },
      handlePaste(view, event) {
        const data = event.clipboardData;
        if (!data || view.state.selection.$from.parent.type.spec.code || data.files.length) return false;
        // Browsers copy an address as a link to itself as well.
        const text = data.getData("text/plain").trim();
        const html = data.getData("text/html");
        if (html) {
          const words = new DOMParser().parseFromString(html, "text/html").body.textContent?.trim();
          const [found] = findAddresses(text);
          if (words !== text || !found || found[1] - found[0] !== text.length) return false;
        }
        return text ? pasteAddress(view, text) : false;
      },
    },
  });
