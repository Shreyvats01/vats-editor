import { CaseSensitive, ChevronDown, ChevronUp, Replace, WholeWord, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useEditorState, useVats } from "../context";
import { ToolButton } from "../ui/button";

/** Finds words in the page, and replaces them. */
export const FindBar = ({ replace: startsWithReplace }: { replace: boolean }) => {
  const context = useVats();
  const { editor, view } = context;
  const { search } = editor;
  const [text, setText] = useState(() => {
    const { from, to } = view.state.selection;
    const words = view.state.doc.textBetween(from, to, "\n");
    return words.includes("\n") || words.length > 100 ? "" : words;
  });
  const [matchCase, setMatchCase] = useState(false);
  const [wholeWord, setWholeWord] = useState(false);
  const [withReplace, setWithReplace] = useState(startsWithReplace);
  const [replacement, setReplacement] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const count = useEditorState(() => search.state.matches.length);
  const current = useEditorState(() => search.state.current);
  const canEdit = view.editable;

  useEffect(() => input.current?.select(), []);
  useEffect(() => search.find(text, { matchCase, wholeWord }), [search, text, matchCase, wholeWord]);
  useEffect(() => () => search.clear(), [search]);

  // A button that is out of use can still have the focus, and Escape has to work from there.
  const status = !text ? "" : count ? `${current + 1} of ${count}` : "No results";
  return (
    <div
      className="vats-find"
      role="search"
      aria-label="Find in this page"
      onKeyDown={(event) => {
        if (event.key !== "Escape") return;
        event.preventDefault();
        context.close();
      }}
    >
      <div>
        <input
          ref={input}
          // biome-ignore lint/a11y/noAutofocus: opened to type into
          autoFocus
          value={text}
          placeholder="Find"
          aria-label="Find"
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
            event.preventDefault();
            if (event.shiftKey) search.previous();
            else search.next();
          }}
        />
        <output>{status}</output>
        <ToolButton label="Match case" pressed={matchCase} onClick={() => setMatchCase(!matchCase)}>
          <CaseSensitive aria-hidden />
        </ToolButton>
        <ToolButton label="Whole words" pressed={wholeWord} onClick={() => setWholeWord(!wholeWord)}>
          <WholeWord aria-hidden />
        </ToolButton>
        <ToolButton label="Previous" aria-disabled={!count} onClick={() => search.previous()}>
          <ChevronUp aria-hidden />
        </ToolButton>
        <ToolButton label="Next" aria-disabled={!count} onClick={() => search.next()}>
          <ChevronDown aria-hidden />
        </ToolButton>
        {canEdit && (
          <ToolButton label="Replace" pressed={withReplace} onClick={() => setWithReplace(!withReplace)}>
            <Replace aria-hidden />
          </ToolButton>
        )}
        <ToolButton label="Close" onClick={() => context.close()}>
          <X aria-hidden />
        </ToolButton>
      </div>
      {withReplace && canEdit && (
        <div>
          <input
            value={replacement}
            placeholder="Replace with"
            aria-label="Replace with"
            onChange={(event) => setReplacement(event.target.value)}
            onKeyDown={(event) => {
              if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
              event.preventDefault();
              search.replace(replacement);
            }}
          />
          <button
            type="button"
            className="vats-button"
            aria-disabled={!count}
            onClick={() => search.replace(replacement)}
          >
            Replace
          </button>
          <button
            type="button"
            className="vats-button vats-quiet"
            aria-disabled={!count}
            onClick={() => search.replaceAll(replacement)}
          >
            Replace all
          </button>
        </div>
      )}
    </div>
  );
};
