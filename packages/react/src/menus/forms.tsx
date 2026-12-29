import { alone, documentSchema } from "@vats-editor/engine";
import { type FormEvent, useEffect, useId, useMemo, useRef, useState } from "react";
import { insertBlock, insertMath } from "../blocks";
import { useVats } from "../context";
import { postOf, videoOf } from "../embeds";
import { selectionAnchor } from "../selection";
import { Popup } from "../ui/popup";
import { drawMath } from "../views/math-view";

const { nodes } = documentSchema;

const EMBEDS = {
  youtube: {
    title: "YouTube video",
    placeholder: "https://www.youtube.com/watch?v=…",
    read: videoOf,
    problem: "This is not the address of a YouTube video",
  },
  twitter: {
    title: "Post on X",
    placeholder: "https://x.com/name/status/…",
    read: postOf,
    problem: "This is not the address of a post on X",
  },
};

/** Asks for the address of a video or post, in the page instead of in a window of the browser. */
export const EmbedForm = ({ type }: { type: keyof typeof EMBEDS }) => {
  const context = useVats();
  const { view } = context;
  const id = useId();
  const { title, placeholder, read, problem: hint } = EMBEDS[type];
  const [src, setSrc] = useState("");
  const [problem, setProblem] = useState("");
  const anchor = useMemo(() => selectionAnchor(view), [view]);
  const add = (event: FormEvent) => {
    event.preventDefault();
    const address = src.trim();
    if (!read(address)) return setProblem(hint);
    context.close();
    const start = videoOf(address)?.start ?? 0;
    const full = /^https?:\/\//i.test(address) ? address : `https://${address}`;
    insertBlock(view, nodes[type].create(type === "youtube" ? { src: full, start } : { src: full }));
  };
  return (
    <Popup
      anchor={anchor}
      className="vats-form"
      role="dialog"
      aria-label={title}
      onDismiss={(by) => context.close({ focus: by === "escape" })}
    >
      <form onSubmit={add}>
        <label htmlFor={id}>{title}</label>
        <input
          id={id}
          data-first
          value={src}
          placeholder={placeholder}
          inputMode="url"
          autoComplete="off"
          spellCheck={false}
          aria-invalid={Boolean(problem)}
          aria-describedby={problem ? `${id}-problem` : undefined}
          onChange={(event) => {
            setSrc(event.target.value);
            setProblem("");
          }}
        />
        {problem && (
          <p id={`${id}-problem`} role="alert" className="vats-problem">
            {problem}
          </p>
        )}
        <div className="vats-actions">
          <button type="submit" className="vats-button">
            Add
          </button>
        </div>
      </form>
    </Popup>
  );
};

/** The source of an equation, with the result below it. */
export const EquationForm = ({ pos }: { pos: number | null }) => {
  const context = useVats();
  const { view } = context;
  const id = useId();
  const [latex, setLatex] = useState(() => String((pos !== null && view.state.doc.nodeAt(pos)?.attrs.latex) || ""));
  const [problem, setProblem] = useState("");
  const result = useRef<HTMLDivElement>(null);
  const anchor = useMemo(
    () => (pos === null ? selectionAnchor(view) : selectionAnchor(view, pos, pos + 1)),
    [view, pos],
  );
  useEffect(() => {
    let current = true;
    if (result.current && latex.trim())
      drawMath(result.current, latex).then((error) => {
        if (current) setProblem(error);
      });
    else setProblem("");
    return () => {
      current = false;
    };
  }, [latex]);
  const save = (event?: FormEvent) => {
    event?.preventDefault();
    context.close();
    insertMath(view, latex.trim(), pos);
    view.focus();
  };
  return (
    <Popup
      anchor={anchor}
      className="vats-form"
      role="dialog"
      aria-label="Equation"
      onDismiss={(by) => context.close({ focus: by === "escape" })}
    >
      <form onSubmit={save}>
        <label htmlFor={id}>Equation in LaTeX</label>
        <textarea
          id={id}
          data-first
          rows={2}
          value={latex}
          placeholder="E = mc^2"
          autoCapitalize="off"
          autoComplete="off"
          spellCheck={false}
          onFocus={(event) => event.target.select()}
          onChange={(event) => setLatex(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
            save(event);
          }}
        />
        <div ref={result} className="vats-equation" hidden={!latex.trim()} />
        {problem && (
          <p role="status" className="vats-problem">
            {problem}
          </p>
        )}
        <div className="vats-actions">
          <button type="submit" className="vats-button">
            {pos === null ? "Add" : latex.trim() ? "Save" : "Remove"}
          </button>
        </div>
      </form>
    </Popup>
  );
};

/** Describes an image for people who cannot see it. */
export const AltForm = ({ pos }: { pos: number }) => {
  const context = useVats();
  const { view } = context;
  const id = useId();
  const node = view.state.doc.nodeAt(pos);
  const [alt, setAlt] = useState(String(node?.attrs.alt ?? ""));
  const [anchor] = useState(() => (view.nodeDOM(pos) as HTMLElement | null)?.querySelector(".vats-image-frame"));
  if (!anchor) return null;
  const save = (event: FormEvent) => {
    event.preventDefault();
    if (view.state.doc.nodeAt(pos)?.type === nodes.image)
      view.dispatch(alone(view.state.tr.setNodeAttribute(pos, "alt", alt.trim() || null)));
    context.close();
  };
  return (
    <Popup
      anchor={anchor}
      placement="top"
      className="vats-form"
      role="dialog"
      aria-label="Alt text"
      onDismiss={(by) => context.close({ focus: by === "escape" })}
    >
      <form onSubmit={save}>
        <label htmlFor={id}>What does this image show?</label>
        <textarea
          id={id}
          data-first
          rows={2}
          value={alt}
          onChange={(event) => setAlt(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) save(event);
          }}
        />
        <p className="vats-hint">Screen readers read this aloud. It also shows if the image does not load.</p>
        <div className="vats-actions">
          <button type="submit" className="vats-button">
            Save
          </button>
        </div>
      </form>
    </Popup>
  );
};
