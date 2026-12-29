import { computePosition, flip, offset, shift } from "@floating-ui/dom";
import { alone, documentSchema, selectBlocks } from "@vats-editor/engine";
import {
  Blocks,
  Bold,
  ChevronDown,
  Code,
  GripVertical,
  Highlighter,
  Italic,
  Link,
  type LucideIcon,
  Plus,
  Redo2,
  Sigma,
  Strikethrough,
  Underline,
  Undo2,
} from "lucide-react";
import type { EditorView } from "prosemirror-view";
import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import { type BlockChoice, runChoice } from "../blocks";
import { type EditorContext, useEditorState, useVats } from "../context";
import { linkAt } from "../plugins/links";
import { openSlash } from "../plugins/slash";
import { activeColors, activeMarks, blockKinds, hasSelectedText, selectionAnchor } from "../selection";
import { moveFocus } from "../ui/arrows";
import { ToolButton } from "../ui/button";
import { Menu } from "../ui/menu";
import { Popup } from "../ui/popup";
import { turnIntoItems } from "./block-menu";
import { ColorPicker } from "./color-picker";

const { marks } = documentSchema;

type MarkName = keyof ReturnType<typeof activeMarks>;
const MARKS: { name: Exclude<MarkName, "link">; label: string; keys: string; icon: LucideIcon }[] = [
  { name: "bold", label: "Bold", keys: "Mod-b", icon: Bold },
  { name: "italic", label: "Italic", keys: "Mod-i", icon: Italic },
  { name: "underline", label: "Underline", keys: "Mod-u", icon: Underline },
  { name: "strike", label: "Strikethrough", keys: "Mod-Shift-s", icon: Strikethrough },
  { name: "code", label: "Code", keys: "Mod-e", icon: Code },
];

export const openLink = (context: EditorContext) => {
  const { selection } = context.view.state;
  if (!selection.$from.parent.inlineContent || selection.$from.parent.type.spec.code) return false;
  context.open({ kind: "link", range: linkAt(selection.$from) });
  return true;
};

/** Selected words become an equation, with themselves as its source. */
const toEquation = (context: EditorContext) => {
  const { state } = context.view;
  const { from, to } = state.selection;
  const latex = state.doc.textBetween(from, to, " ").replace(/^\$+|\$+$/g, "");
  context.view.dispatch(alone(state.tr.replaceSelectionWith(documentSchema.nodes.math.create({ latex }), false)));
  context.view.focus();
};

const DropDown = ({
  button,
  children,
}: { button: (open: boolean, toggle: () => void) => ReactNode; children: (close: () => void) => ReactNode }) => {
  const [open, setOpen] = useState(false);
  const place = useRef<HTMLSpanElement>(null);
  const { view } = useVats();
  const close = () => {
    setOpen(false);
    view.focus();
  };
  return (
    <>
      <span ref={place}>{button(open, () => setOpen(!open))}</span>
      {open && place.current && (
        <Popup
          anchor={place.current}
          className="vats-menu"
          gap={8}
          onDismiss={(by) => (by === "escape" ? close() : setOpen(false))}
        >
          {children(close)}
        </Popup>
      )}
    </>
  );
};

const TurnInto = ({ choices, compact = false }: { choices: BlockChoice[]; compact?: boolean }) => {
  const context = useVats();
  const kinds = useEditorState(blockKinds);
  const current = choices.find(({ kind }) => kind && kinds.length === 1 && kinds[0] === kind);
  const { title, icon: Icon } = current ?? { title: "Multiple", icon: Blocks };
  return (
    <DropDown
      button={(open, toggle) => (
        <button
          type="button"
          className="vats-tool vats-turn"
          aria-haspopup="menu"
          aria-expanded={open}
          data-tip="Turn into"
          onMouseDown={(event) => event.preventDefault()}
          onClick={toggle}
        >
          {compact && <Icon aria-hidden />}
          <span className={compact ? "vats-hidden" : undefined}>{title}</span>
          {!compact && <ChevronDown aria-hidden />}
        </button>
      )}
    >
      {(close) => (
        <Menu
          label="Turn into"
          items={turnIntoItems(choices, kinds, (choice) => runChoice(context, choice))}
          onDone={close}
        />
      )}
    </DropDown>
  );
};

const Colors = () => {
  const { text, highlight } = useEditorState(activeColors);
  return (
    <DropDown
      button={(open, toggle) => (
        <ToolButton label="Text color" aria-haspopup="true" aria-expanded={open} onClick={toggle}>
          <span className="vats-color-sample" data-text={text ?? "default"} data-highlight={highlight ?? "default"}>
            <Highlighter aria-hidden />
          </span>
        </ToolButton>
      )}
    >
      {(close) => <ColorPicker onDone={close} />}
    </DropDown>
  );
};

const TextTools = ({ only }: { only?: string[] }) => {
  const context = useVats();
  const active = useEditorState(activeMarks);
  return (
    <>
      {MARKS.filter(({ name }) => !only || only.includes(name)).map(({ name, label, keys, icon: Icon }) => (
        <ToolButton
          key={name}
          label={label}
          keys={keys}
          pressed={active[name]}
          onClick={() => context.editor.toggleMark(marks[name])}
        >
          <Icon aria-hidden />
        </ToolButton>
      ))}
      <ToolButton label="Link" keys="Mod-k" pressed={active.link} onClick={() => openLink(context)}>
        <Link aria-hidden />
      </ToolButton>
    </>
  );
};

/** Next to the selected words, but never on top of them. */
const place = async (view: EditorView, toolbar: HTMLElement) => {
  const anchor = selectionAnchor(view);
  const options = { strategy: "fixed", placement: "top-start" } as const;
  const { x, y } = await computePosition(anchor, toolbar, {
    ...options,
    middleware: [offset(8), flip({ padding: 8, fallbackPlacements: ["bottom-start"] }), shift({ padding: 8 })],
  });
  const words = anchor.getBoundingClientRect();
  const { height } = toolbar.getBoundingClientRect();
  const { innerHeight } = window;
  const covers = y < words.bottom && y + height > words.top;
  const fits = y >= 0 && y + height <= innerHeight;
  if (!covers && fits) return { x, y };
  // The selection fills the window, so the free side of the end that moves is the best place left.
  const { anchor: start, head } = view.state.selection;
  const caret = view.coordsAtPos(head, head > start ? -1 : 1);
  const wanted = head > start ? caret.bottom + 8 : caret.top - height - 8;
  return { x, y: Math.max(8, Math.min(wanted, innerHeight - height - 8)) };
};

/** Tools for the selected words. */
export const Toolbar = ({ choices }: { choices: BlockChoice[] }) => {
  const context = useVats();
  const { view } = context;
  const ref = useRef<HTMLDivElement>(null);
  const isWanted = useEditorState(
    (state, { overlay }) => hasSelectedText(state) && (!overlay || overlay.kind === "find"),
  );
  // Moves the toolbar along with every change, but only while there is one.
  const state = useEditorState((state) => (isWanted ? state : null));
  const [selecting, setSelecting] = useState(false);
  const [focused, setFocused] = useState(false);

  useEffect(() => {
    const { dom } = view;
    const down = (event: PointerEvent) => dom.contains(event.target as Node) && setSelecting(true);
    const up = () => setSelecting(false);
    const focus = () =>
      setFocused(
        dom.contains(document.activeElement) || Boolean(document.activeElement?.closest(".vats-toolbar, .vats-menu")),
      );
    const later = () => setTimeout(focus);
    document.addEventListener("pointerdown", down);
    document.addEventListener("pointerup", up);
    document.addEventListener("pointercancel", up);
    document.addEventListener("focusin", focus);
    document.addEventListener("focusout", later);
    focus();
    return () => {
      document.removeEventListener("pointerdown", down);
      document.removeEventListener("pointerup", up);
      document.removeEventListener("pointercancel", up);
      document.removeEventListener("focusin", focus);
      document.removeEventListener("focusout", later);
    };
  }, [view]);

  const isShown = isWanted && !selecting && focused;
  useLayoutEffect(() => {
    const toolbar = ref.current;
    if (!toolbar || !isShown) return;
    if (!toolbar.matches(":popover-open")) toolbar.showPopover?.();
    let current = true;
    const move = () =>
      place(view, toolbar).then(({ x, y }) => {
        if (!current) return;
        toolbar.style.translate = `${Math.round(x)}px ${Math.round(y)}px`;
        toolbar.dataset.placed = "";
      });
    move();
    window.addEventListener("scroll", move, { capture: true, passive: true });
    window.addEventListener("resize", move);
    return () => {
      current = false;
      window.removeEventListener("scroll", move, { capture: true });
      window.removeEventListener("resize", move);
    };
  }, [view, isShown, state]);

  if (!isShown) return null;
  return (
    <div
      ref={ref}
      {...{ popover: "manual" }}
      role="toolbar"
      aria-label="Text"
      className="vats-popup vats-toolbar"
      onKeyDown={(event) => {
        if (event.defaultPrevented || moveFocus(event, { across: true }) || event.key !== "Escape") return;
        event.preventDefault();
        view.focus();
      }}
    >
      <TurnInto choices={choices} />
      <TextTools />
      <ToolButton label="Equation" onClick={() => toEquation(context)}>
        <Sigma aria-hidden />
      </ToolButton>
      <Colors />
    </div>
  );
};

/** Goes to the toolbar with the keyboard, as in most editors. */
export const focusToolbar = (root: HTMLElement) => {
  const button = root.querySelector<HTMLElement>(".vats-toolbar button, .vats-dock button");
  button?.focus();
  return Boolean(button);
};

/**
 * The tools of a phone or tablet. They stay right above the keyboard, where a thumb reaches them, and are few
 * enough to all fit on the screen: those for words while some are selected, and those for the block otherwise.
 */
export const Dock = ({ choices }: { choices: BlockChoice[] }) => {
  const context = useVats();
  const { view, editor } = context;
  const ref = useRef<HTMLDivElement>(null);
  const more = useRef<HTMLButtonElement>(null);
  const [shown, setShown] = useState(false);
  const onWords = useEditorState(hasSelectedText);

  useEffect(() => {
    const focus = () => setShown(Boolean(document.activeElement && context.root.contains(document.activeElement)));
    const later = () => setTimeout(focus);
    document.addEventListener("focusin", focus);
    document.addEventListener("focusout", later);
    focus();
    return () => {
      document.removeEventListener("focusin", focus);
      document.removeEventListener("focusout", later);
    };
  }, [context]);

  useLayoutEffect(() => {
    const dock = ref.current;
    const screen = window.visualViewport;
    if (!dock || !shown) return;
    if (!dock.matches(":popover-open")) dock.showPopover?.();
    // The keyboard covers the lower part of the window without making it smaller.
    const move = () => {
      const hidden = screen ? window.innerHeight - screen.height - screen.offsetTop : 0;
      dock.style.bottom = `${Math.max(0, Math.round(hidden))}px`;
    };
    move();
    screen?.addEventListener("resize", move);
    screen?.addEventListener("scroll", move);
    return () => {
      screen?.removeEventListener("resize", move);
      screen?.removeEventListener("scroll", move);
    };
  }, [shown]);

  if (!shown) return null;
  return (
    <div
      ref={ref}
      {...{ popover: "manual" }}
      role="toolbar"
      aria-label="Tools"
      className="vats-dock"
      onKeyDown={(event) => moveFocus(event, { across: true })}
    >
      {onWords ? (
        <>
          <TurnInto choices={choices} compact />
          <TextTools />
          <Colors />
        </>
      ) : (
        <>
          <ToolButton label="Insert a block" onClick={() => openSlash(view)}>
            <Plus aria-hidden />
          </ToolButton>
          <ToolButton
            ref={more}
            label="This block"
            aria-haspopup="menu"
            onClick={() => {
              selectBlocks(view.state, view.dispatch);
              if (more.current) context.open({ kind: "block", anchor: more.current });
            }}
          >
            <GripVertical aria-hidden />
          </ToolButton>
          <TurnInto choices={choices} compact />
          <TextTools only={["bold", "italic"]} />
          <ToolButton label="Undo" onClick={() => editor.undo()}>
            <Undo2 aria-hidden />
          </ToolButton>
          <ToolButton label="Redo" onClick={() => editor.redo()}>
            <Redo2 aria-hidden />
          </ToolButton>
        </>
      )}
    </div>
  );
};
