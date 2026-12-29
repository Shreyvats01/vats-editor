import type { Editor } from "@vats-editor/react";
import { Check, Copy, Download, X } from "lucide-react";
import { type KeyboardEvent, useEffect, useRef, useState } from "react";

export const FORMATS = {
  markdown: { name: "Markdown", file: "md", type: "text/markdown" },
  html: { name: "HTML", file: "html", type: "text/html" },
  json: { name: "JSON", file: "json", type: "application/json" },
} as const;
export type FormatName = keyof typeof FORMATS;
const names = Object.keys(FORMATS) as FormatName[];

export const write = async (editor: Editor, format: FormatName) =>
  format === "json" ? JSON.stringify(editor.view.state.doc, null, 2) : editor.export(format);

/** Pages shown inside of another one are often not allowed to. */
export const canDownload = window.parent === window;

export const download = (text: string, title: string, format: FormatName) => {
  const { file, type } = FORMATS[format];
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([text], { type }));
  link.download = `${title.trim().replace(/[\\/:*?"<>|]+/g, "-") || "Untitled"}.${file}`;
  link.click();
  URL.revokeObjectURL(link.href);
};

/** What the page looks like to other programs. It only reads the page, and never changes it. */
export const Inspector = ({
  editor,
  version,
  title,
  onClose,
}: { editor: Editor; version: number; title: string; onClose(): void }) => {
  const [format, setFormat] = useState<FormatName>("markdown");
  const [text, setText] = useState("");
  const [copied, setCopied] = useState(false);
  const tabs = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let current = true;
    const timer = setTimeout(async () => {
      const written = await write(editor, format).catch((error) => `This page could not be converted: ${error}`);
      if (current) setText(written);
    }, 150);
    setCopied(false);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [editor, format, version]);

  const move = (event: KeyboardEvent) => {
    const by = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
    if (!by) return;
    event.preventDefault();
    const next = names[(names.indexOf(format) + by + names.length) % names.length] ?? "markdown";
    setFormat(next);
    tabs.current?.querySelector<HTMLElement>(`[data-format=${next}]`)?.focus();
  };

  return (
    <aside className="inspector" aria-label="Source of the page">
      <header>
        <div ref={tabs} role="tablist" aria-label="Format" onKeyDown={move}>
          {names.map((name) => (
            <button
              key={name}
              type="button"
              role="tab"
              id={`tab-${name}`}
              data-format={name}
              aria-selected={name === format}
              aria-controls="source"
              tabIndex={name === format ? 0 : -1}
              onClick={() => setFormat(name)}
            >
              {FORMATS[name].name}
            </button>
          ))}
        </div>
        <button
          type="button"
          className="icon"
          aria-label={copied ? "Copied" : "Copy source"}
          onClick={() =>
            navigator.clipboard.writeText(text).then(
              () => setCopied(true),
              () => {},
            )
          }
        >
          {copied ? <Check aria-hidden /> : <Copy aria-hidden />}
        </button>
        {canDownload && (
          <button
            type="button"
            className="icon"
            aria-label="Download source"
            onClick={() => download(text, title, format)}
          >
            <Download aria-hidden />
          </button>
        )}
        <button type="button" className="icon" aria-label="Close source" onClick={onClose}>
          <X aria-hidden />
        </button>
      </header>
      {/* biome-ignore lint/a11y/noNoninteractiveTabindex: long lines scroll, which has to work without a mouse */}
      <pre id="source" role="tabpanel" aria-labelledby={`tab-${format}`} tabIndex={0}>
        {text}
      </pre>
    </aside>
  );
};
