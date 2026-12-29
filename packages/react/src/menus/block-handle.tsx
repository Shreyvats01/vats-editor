import { BlockSelection, alone } from "@vats-editor/engine";
import { GripVertical, Plus } from "lucide-react";
import type { Node as DocumentNode } from "prosemirror-model";
import { TextSelection } from "prosemirror-state";
import type { EditorView } from "prosemirror-view";
import { type PointerEvent as ReactPointerEvent, useEffect, useRef, useState } from "react";
import { useDocumentChange, useEditorState, useVats } from "../context";
import { openSlash } from "../plugins/slash";
import { selectBlockAt } from "../selection";
import { ToolButton } from "../ui/button";

interface Place {
  pos: number;
  element: HTMLElement;
  /** The document that the position belongs to. */
  doc: DocumentNode;
}

/** The innermost block at this height. The right edge of the page belongs to every block in it. */
const blockAt = (view: EditorView, y: number): Place | null => {
  const page = view.dom.getBoundingClientRect();
  const style = getComputedStyle(view.dom);
  const x = page.right - Number.parseFloat(style.paddingRight) - 3;
  // Between two blocks, the one above counts.
  for (const height of [y, y - 6, y - 12]) {
    const hit = document
      .elementsFromPoint(x, height)
      .find((element) => view.dom.contains(element) && element !== view.dom);
    const element = hit?.closest<HTMLElement>("[data-id]");
    if (!element) continue;
    const { id } = element.dataset;
    let pos = -1;
    // The position is not kept on the page, and changes with everything typed above it.
    const inside = view.posAtDOM(element, 0);
    const $inside = view.state.doc.resolve(inside);
    for (let depth = $inside.depth; depth > 0; depth--) {
      if ($inside.node(depth).attrs.id === id) pos = $inside.before(depth);
    }
    if (pos < 0 && $inside.nodeAfter?.attrs.id === id) pos = inside;
    if (pos < 0 && $inside.nodeBefore?.attrs.id === id) pos = inside - ($inside.nodeBefore?.nodeSize ?? 0);
    if (pos >= 0) return { pos, element, doc: view.state.doc };
  }
  return null;
};

/** The middle of the first line of a block, where its controls belong. */
const firstLine = (element: HTMLElement) => {
  const line = element.matches("p, h1, h2, h3, h4, h5, h6") ? element : element.querySelector<HTMLElement>("p");
  if (!line || element.matches(".vats-code, .vats-image, .vats-embed")) {
    const { top, height } = element.getBoundingClientRect();
    return top + Math.min(height / 2, 18);
  }
  const style = getComputedStyle(line);
  const height = Number.parseFloat(style.lineHeight) || Number.parseFloat(style.fontSize) * 1.5;
  return line.getBoundingClientRect().top + Number.parseFloat(style.paddingTop) + height / 2;
};

const scrollParent = (element: HTMLElement): Element => {
  for (let parent = element.parentElement; parent; parent = parent.parentElement) {
    if (/auto|scroll/.test(getComputedStyle(parent).overflowY) && parent.scrollHeight > parent.clientHeight)
      return parent;
  }
  return document.scrollingElement ?? document.documentElement;
};

export const BlockHandle = () => {
  const context = useVats();
  const { view, editor, root } = context;
  const [place, setPlace] = useState<Place | null>(null);
  const [line, setLine] = useState<{ top: number; left: number; width: number } | null>(null);
  const handle = useRef<HTMLDivElement>(null);
  const grip = useRef<HTMLButtonElement>(null);
  const isOpen = useEditorState((_, { overlay }) => overlay?.kind === "block");
  const busy = useRef(false);
  busy.current = isOpen || Boolean(line);

  useEffect(() => {
    let frame = 0;
    const move = (event: PointerEvent) => {
      if (event.pointerType === "touch" || busy.current || event.buttons) return;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        if (handle.current?.contains(event.target as Node)) return;
        const found = view.isDestroyed ? null : blockAt(view, event.clientY);
        setPlace((last) => (last?.element === found?.element && last?.doc === found?.doc ? last : found));
      });
    };
    const leave = () => {
      cancelAnimationFrame(frame);
      if (!busy.current) setPlace(null);
    };
    root.addEventListener("pointermove", move);
    root.addEventListener("pointerleave", leave);
    return () => {
      cancelAnimationFrame(frame);
      root.removeEventListener("pointermove", move);
      root.removeEventListener("pointerleave", leave);
    };
  }, [view, root]);

  // Typing moves the text away from under the controls. They come back with the next move of the mouse.
  useDocumentChange(() => {
    if (!busy.current) setPlace(null);
  });
  const isStale = !busy.current && place?.doc !== view.state.doc;
  if (!place || isStale || !place.element.isConnected) return line && <DropLine {...line} />;

  const origin = (handle.current?.offsetParent ?? root.querySelector(".vats-page") ?? root).getBoundingClientRect();
  const isItem = place.element.matches("li");
  const left = place.element.getBoundingClientRect().left - origin.left - (isItem ? 24 : 0);

  const insertBelow = () => {
    const { state } = view;
    const node = state.doc.nodeAt(place.pos);
    if (!node) return;
    const text = node.isTextblock ? node : node.firstChild;
    const isEmpty = text?.isTextblock && !text.content.size && !text.type.spec.code && node.childCount <= 1;
    const { tr } = state;
    if (isEmpty) tr.setSelection(TextSelection.near(tr.doc.resolve(place.pos + 1)));
    else {
      const end = place.pos + node.nodeSize;
      const line = isItem ? node.type.createAndFill() : state.schema.nodes.paragraph?.create();
      if (line) tr.insert(end, line);
      tr.setSelection(TextSelection.near(tr.doc.resolve(end + 1)));
    }
    view.dispatch(alone(tr));
    openSlash(view);
  };

  const openMenu = () => {
    if (!grip.current) return;
    selectBlockAt(view, place.pos);
    context.open({ kind: "block", anchor: grip.current });
  };

  const drag = (event: ReactPointerEvent<HTMLButtonElement>) => {
    if (event.button !== 0) return;
    const button = event.currentTarget;
    const { pointerId, clientY: startY, clientX: startX } = event;
    const scroller = scrollParent(view.dom);
    let ghost: HTMLElement | null = null;
    let target: number | null = null;
    let y = startY;
    let frame = 0;

    const start = () => {
      selectBlockAt(view, place.pos);
      const { from, to } = view.state.selection;
      ghost = document.createElement("div");
      ghost.className = "vats-ghost";
      ghost.setAttribute("aria-hidden", "true");
      view.state.doc.nodesBetween(from, to, (_node, pos) => {
        if (pos < from) return true;
        const dom = view.nodeDOM(pos);
        if (dom && (ghost?.childElementCount ?? 0) < 5) ghost?.append(dom.cloneNode(true));
        return false;
      });
      ghost.style.width = `${view.dom.clientWidth}px`;
      root.append(ghost);
      root.classList.add("vats-dragging");
      frame = requestAnimationFrame(scroll);
    };
    const show = () => {
      const found = blockAt(view, y);
      if (!found) return;
      const box = found.element.getBoundingClientRect();
      const after = y > box.top + box.height / 2;
      const size = view.state.doc.nodeAt(found.pos)?.nodeSize ?? 0;
      target = after ? found.pos + size : found.pos;
      const page = root.querySelector(".vats-page")?.getBoundingClientRect() ?? box;
      setLine({ top: (after ? box.bottom : box.top) - page.top, left: box.left - page.left, width: box.width });
    };
    /** Near the edges of the window, the page moves along. */
    const scroll = () => {
      const edge = 56;
      const { innerHeight } = window;
      const by = y < edge ? y - edge : y > innerHeight - edge ? y - innerHeight + edge : 0;
      if (by) {
        scroller.scrollBy(0, by / 4);
        show();
      }
      frame = requestAnimationFrame(scroll);
    };
    const move = (event: PointerEvent) => {
      if (!ghost) {
        if (Math.hypot(event.clientX - startX, event.clientY - startY) < 4) return;
        start();
      }
      y = event.clientY;
      if (ghost) ghost.style.translate = `${event.clientX + 12}px ${event.clientY + 8}px`;
      show();
    };
    const stop = (drop: boolean) => {
      cancelAnimationFrame(frame);
      button.removeEventListener("pointermove", move);
      button.removeEventListener("pointerup", up);
      button.removeEventListener("pointercancel", cancel);
      window.removeEventListener("keydown", onEscape, true);
      if (!ghost) {
        if (drop) openMenu();
        return;
      }
      ghost.remove();
      root.classList.remove("vats-dragging");
      setLine(null);
      if (drop && target !== null && view.state.selection instanceof BlockSelection) editor.moveBlocks(target);
      setPlace(null);
      view.focus();
    };
    const up = () => stop(true);
    const cancel = () => stop(false);
    const onEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      stop(false);
    };
    button.setPointerCapture(pointerId);
    button.addEventListener("pointermove", move);
    button.addEventListener("pointerup", up);
    button.addEventListener("pointercancel", cancel);
    window.addEventListener("keydown", onEscape, true);
  };

  return (
    <>
      <div
        ref={handle}
        className="vats-handle"
        style={{ top: firstLine(place.element) - origin.top, left }}
        data-block={place.element.dataset.id}
      >
        <ToolButton label="Insert a block below" tabIndex={-1} onClick={insertBelow}>
          <Plus aria-hidden />
        </ToolButton>
        <ToolButton
          ref={grip}
          label="Drag to move, click for more"
          className="vats-grip"
          tabIndex={-1}
          aria-haspopup="menu"
          aria-expanded={isOpen}
          onPointerDown={drag}
          onKeyDown={(event) => {
            if (event.key !== "Enter" && event.key !== " ") return;
            event.preventDefault();
            openMenu();
          }}
        >
          <GripVertical aria-hidden />
        </ToolButton>
      </div>
      {line && <DropLine {...line} />}
    </>
  );
};

const DropLine = (place: { top: number; left: number; width: number }) => (
  <div className="vats-drop-line" style={place} />
);
