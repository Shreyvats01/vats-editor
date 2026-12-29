import { alone, documentSchema } from "@vats-editor/engine";
import { Check, Copy, Pencil, Unlink } from "lucide-react";
import { TextSelection } from "prosemirror-state";
import { type FormEvent, useEffect, useId, useMemo, useRef, useState } from "react";
import { useEditorState, useVats } from "../context";
import { holdSelection } from "../plugins/held-selection";
import { type LinkRange, linkAt, toHref } from "../plugins/links";
import { selectionAnchor } from "../selection";
import { ToolButton } from "../ui/button";
import { Popup } from "../ui/popup";

const { link } = documentSchema.marks;

/** Adds a link to the selected words, or changes the one around the cursor. */
export const LinkForm = ({ range }: { range: LinkRange | null }) => {
  const context = useVats();
  const { view } = context;
  const id = useId();
  const [href, setHref] = useState(range?.href ?? "");
  const [text, setText] = useState("");
  const [problem, setProblem] = useState("");
  const { from, to, empty } = view.state.selection;
  const [start, end] = range && empty ? [range.from, range.to] : [from, to];
  const needsText = !range && empty;
  // The page can change below an open form, but what it is about stays the same.
  const [place] = useState({ start, end });
  const anchor = useMemo(() => selectionAnchor(view, place.start, place.end), [view, place]);

  useEffect(() => {
    holdSelection(view, true);
    return () => holdSelection(view, false);
  }, [view]);

  const save = (event: FormEvent) => {
    event.preventDefault();
    const address = toHref(href);
    if (!href.trim() && range) return remove();
    if (!address) return setProblem("This is not an address for a link");
    const { tr } = view.state;
    let until = place.end;
    if (needsText) {
      const words = text.trim() || href.trim();
      tr.insertText(words, place.start);
      until = place.start + words.length;
    }
    tr.removeMark(place.start, until, link).addMark(place.start, until, link.create({ href: address }));
    tr.setSelection(TextSelection.create(tr.doc, until)).removeStoredMark(link);
    view.dispatch(alone(tr));
    context.close();
  };
  const remove = () => {
    view.dispatch(alone(view.state.tr.removeMark(place.start, place.end, link)));
    context.close();
  };

  return (
    <Popup
      anchor={anchor}
      className="vats-form"
      role="dialog"
      aria-label="Link"
      onDismiss={(by) => context.close({ focus: by === "escape" })}
    >
      <form onSubmit={save}>
        <label htmlFor={`${id}-href`}>Address</label>
        <input
          id={`${id}-href`}
          data-first
          value={href}
          inputMode="url"
          autoCapitalize="off"
          autoComplete="off"
          spellCheck={false}
          placeholder="example.com"
          aria-invalid={Boolean(problem)}
          aria-describedby={problem ? `${id}-problem` : undefined}
          onFocus={(event) => event.target.select()}
          onChange={(event) => {
            setHref(event.target.value);
            setProblem("");
          }}
        />
        {problem && (
          <p id={`${id}-problem`} role="alert" className="vats-problem">
            {problem}
          </p>
        )}
        {needsText && (
          <>
            <label htmlFor={`${id}-text`}>Text</label>
            <input
              id={`${id}-text`}
              value={text}
              placeholder="The address, if left empty"
              onChange={(event) => setText(event.target.value)}
            />
          </>
        )}
        <div className="vats-actions">
          {range && (
            <button type="button" className="vats-button vats-quiet" onClick={remove}>
              Remove link
            </button>
          )}
          <button type="submit" className="vats-button">
            {range ? "Save" : "Add link"}
          </button>
        </div>
      </form>
    </Popup>
  );
};

/** Shows where a link goes, for the link under the mouse or around the cursor. */
export const LinkCard = () => {
  const context = useVats();
  const { view, root } = context;
  const [hovered, setHovered] = useState<LinkRange | null>(null);
  const [copied, setCopied] = useState(false);
  const isBusy = useEditorState((_, { overlay }) => Boolean(overlay));
  const inside = useEditorState(({ selection }) =>
    selection.empty && view.hasFocus() ? linkAt(selection.$from) : null,
  );
  const doc = useEditorState((state) => state.doc);
  const [dismissed, setDismissed] = useState<number | null>(null);
  const card = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let timer = 0;
    const later = (then: () => void, delay: number) => {
      clearTimeout(timer);
      timer = window.setTimeout(then, delay);
    };
    const over = (event: PointerEvent) => {
      if (event.pointerType === "touch") return;
      const target = event.target as Element;
      if (target.closest(".vats-link-card")) return clearTimeout(timer);
      const anchor = view.dom.contains(target) ? target.closest("a[href]") : null;
      if (!anchor) return later(() => setHovered(null), 250);
      later(() => {
        if (!view.isDestroyed && anchor.isConnected && !event.buttons)
          setHovered(linkAt(view.state.doc.resolve(view.posAtDOM(anchor, 0))));
      }, 300);
    };
    root.addEventListener("pointerover", over);
    return () => {
      clearTimeout(timer);
      root.removeEventListener("pointerover", over);
    };
  }, [view, root]);
  useEffect(() => setHovered(null), [doc]);

  const shown = hovered ?? (inside && inside.from !== dismissed ? inside : null);
  const [from, to, href] = [shown?.from, shown?.to, shown?.href ?? ""];
  useEffect(() => {
    if (!inside) setDismissed(null);
    setCopied(false);
  }, [inside]);
  const anchor = useMemo(
    () => (from === undefined || to === undefined ? null : selectionAnchor(view, from, to)),
    [view, from, to],
  );
  const isOpen = Boolean(shown && anchor && href && !isBusy);
  const close = () => {
    setHovered(null);
    setDismissed(from ?? null);
  };
  useEffect(() => {
    if (!isOpen) return;
    // The focus is in the text, where Escape would select the block.
    const onEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopImmediatePropagation();
      setHovered(null);
      setDismissed(from ?? null);
    };
    view.dom.addEventListener("keydown", onEscape, true);
    return () => view.dom.removeEventListener("keydown", onEscape, true);
  }, [view, isOpen, from]);
  if (!isOpen || !shown || !anchor) return null;

  return (
    <Popup anchor={anchor} className="vats-link-card" role="group" aria-label="Link" onDismiss={close}>
      <div ref={card}>
        <a href={href} target="_blank" rel="noopener noreferrer" data-tip="Open">
          {href.replace(/^(https?:\/\/(www\.)?|mailto:)/, "").replace(/\/$/, "")}
        </a>
        <ToolButton
          label={copied ? "Copied" : "Copy link"}
          onClick={() =>
            navigator.clipboard.writeText(href).then(
              () => setCopied(true),
              () => {},
            )
          }
        >
          {copied ? <Check aria-hidden /> : <Copy aria-hidden />}
        </ToolButton>
        {view.editable && (
          <>
            <ToolButton
              label="Edit link"
              onClick={() => {
                view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, shown.to)));
                setHovered(null);
                context.open({ kind: "link", range: shown });
              }}
            >
              <Pencil aria-hidden />
            </ToolButton>
            <ToolButton
              label="Remove link"
              onClick={() => view.dispatch(alone(view.state.tr.removeMark(shown.from, shown.to, link)))}
            >
              <Unlink aria-hidden />
            </ToolButton>
          </>
        )}
      </div>
    </Popup>
  );
};
