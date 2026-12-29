import { type Editor, VatsEditor, countWords, useAutosave } from "@vats-editor/react";
import { BookOpen, Ellipsis, Moon, PanelRight, Pencil, Sun } from "lucide-react";
import { type KeyboardEvent, type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { FORMATS, type FormatName, Inspector, canDownload, download, write } from "./inspector";
import { type Page, forgetPage, loadPage, savePage } from "./storage";
import { upload } from "./upload";

const wasm = (name: string) =>
  typeof WASM_BASE64 === "undefined"
    ? new URL(name, document.baseURI)
    : Uint8Array.from(atob(WASM_BASE64[name] ?? ""), (char) => char.charCodeAt(0));
/** Read when they are needed, and only once. */
const assets = {
  get engine() {
    return wasm("vats_wasm_bg.wasm");
  },
  get converter() {
    return wasm("vats_convert_wasm_bg.wasm");
  },
};

const plural = (count: number, one: string) => `${count.toLocaleString()} ${one}${count === 1 ? "" : "s"}`;

const useTheme = () => {
  const [dark, setDark] = useState(() => {
    try {
      const saved = localStorage.getItem("vats-theme");
      if (saved) return saved === "dark";
    } catch {}
    // Some sites that show this page say which colors they use.
    const { theme } = document.documentElement.dataset;
    return theme ? theme === "dark" : window.matchMedia("(prefers-color-scheme: dark)").matches;
  });
  useEffect(() => {
    document.documentElement.style.colorScheme = dark ? "dark" : "light";
  }, [dark]);
  const toggle = () => {
    setDark(!dark);
    try {
      localStorage.setItem("vats-theme", dark ? "light" : "dark");
    } catch {}
  };
  return [dark, toggle] as const;
};

export const App = () => {
  const [page, setPage] = useState(loadPage);
  const [round, setRound] = useState(0);
  const [title, setTitle] = useState(page.title);
  const [editor, setEditor] = useState<Editor | null>(null);
  const [reading, setReading] = useState(false);
  const [source, setSource] = useState(false);
  const [version, setVersion] = useState(0);
  const [counts, setCounts] = useState({ words: 0, characters: 0 });
  const [notice, setNotice] = useState("");
  const [dark, toggleDark] = useTheme();
  const titleNow = useRef(title);
  const { autosave, state } = useAutosave<Page>(savePage);

  const count = useCallback((editor: Editor) => setCounts(countWords(editor.view.state.doc)), []);
  const ready = useCallback(
    (editor: Editor) => {
      setEditor(editor);
      count(editor);
      // For the tests, and for a look from the console.
      Object.assign(window, { vats: editor });
    },
    [count],
  );
  const save = (editor: Editor) =>
    autosave.changed(() => ({ title: titleNow.current, content: editor.view.state.doc.toJSON() }));

  const timer = useRef(0);
  const changed = (editor: Editor) => {
    save(editor);
    // Counting waits for a pause, so that it never holds up typing.
    clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      count(editor);
      setVersion((version) => version + 1);
    }, 150);
  };
  const rename = (title: string) => {
    titleNow.current = title;
    setTitle(title);
    if (editor) save(editor);
  };

  const startOver = () => {
    autosave.discard();
    forgetPage();
    const sample = loadPage();
    titleNow.current = sample.title;
    setTitle(sample.title);
    setPage(sample);
    setRound(round + 1);
  };
  const say = (message: string) => {
    setNotice(message);
    window.setTimeout(() => setNotice(""), 3000);
  };
  const copy = async (format: FormatName) => {
    if (!editor) return;
    try {
      await navigator.clipboard.writeText(await write(editor, format));
      say(`${FORMATS[format].name} copied`);
    } catch {
      say("The browser did not allow copying");
    }
  };
  const picker = useRef<HTMLInputElement>(null);
  const open = async (file: File) => {
    try {
      await editor?.import(await file.text(), /\.html?$/i.test(file.name) ? "html" : "markdown");
      rename(file.name.replace(/\.\w+$/, ""));
    } catch {
      say(`${file.name} could not be opened`);
    }
  };
  const print = (format: FormatName) => async () => {
    if (editor) download(await write(editor, format), title, format);
  };

  return (
    <div className="app" data-source={source || undefined}>
      <header className="bar">
        <span className="brand">Vats Editor</span>
        <div className="status">
          <output data-state={state}>
            {reading ? "Reading" : { saving: "Saving…", failed: "Not saved", saved: "Saved" }[state]}
          </output>
          {state === "failed" && (
            <button type="button" onClick={() => autosave.flush()}>
              Try again
            </button>
          )}
          <span className="wide">{plural(counts.words, "word")}</span>
        </div>
        <button
          type="button"
          className="word"
          aria-label={reading ? "Edit" : "Read"}
          onClick={() => setReading(!reading)}
        >
          {reading ? <Pencil aria-hidden /> : <BookOpen aria-hidden />}
          <span>{reading ? "Edit" : "Read"}</span>
        </button>
        <button
          type="button"
          className="word"
          aria-label="Source"
          aria-pressed={source}
          onClick={() => setSource(!source)}
        >
          <PanelRight aria-hidden />
          <span>Source</span>
        </button>
        <button type="button" className="icon" aria-label={dark ? "Light colors" : "Dark colors"} onClick={toggleDark}>
          {dark ? <Sun aria-hidden /> : <Moon aria-hidden />}
        </button>
        <MoreMenu>
          {(item) => (
            <>
              {item("Copy as Markdown", () => copy("markdown"))}
              {item("Copy as HTML", () => copy("html"))}
              <hr />
              {canDownload && (
                <>
                  {item("Download Markdown", print("markdown"))}
                  {item("Download HTML", print("html"))}
                  {item("Download JSON", print("json"))}
                  <hr />
                </>
              )}
              {item("Open Markdown or HTML", () => picker.current?.click())}
              {item("Start over with the sample", startOver)}
              <hr />
              <p>
                {plural(counts.words, "word")}, {plural(counts.characters, "character")}
              </p>
            </>
          )}
        </MoreMenu>
      </header>

      <input
        ref={picker}
        type="file"
        hidden
        accept=".md,.markdown,.txt,.html,.htm"
        onChange={({ target }) => {
          const [file] = target.files ?? [];
          if (file) open(file);
          // Otherwise the same file could not be opened twice.
          target.value = "";
        }}
      />
      <main>
        <VatsEditor
          key={round}
          content={page.content}
          assets={assets}
          title={title}
          onTitleChange={rename}
          editable={!reading}
          onReady={ready}
          onChange={changed}
          upload={upload}
        />
      </main>
      {source && editor && (
        <Inspector editor={editor} version={version} title={title} onClose={() => setSource(false)} />
      )}

      <output className="toast" data-shown={notice ? "" : undefined}>
        {notice}
      </output>
    </div>
  );
};

type Item = (label: string, run: () => void) => ReactNode;

const MoreMenu = ({ children }: { children: (item: Item) => ReactNode }) => {
  const [open, setOpen] = useState(false);
  const place = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    place.current?.querySelector<HTMLElement>("[role=menuitem]")?.focus();
    const outside = (event: Event) => {
      if (!place.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [open]);
  const close = () => {
    setOpen(false);
    place.current?.querySelector("button")?.focus();
  };
  const keyDown = (event: KeyboardEvent) => {
    if (!open) return;
    const items = Array.from(place.current?.querySelectorAll<HTMLElement>("[role=menuitem]") ?? []);
    const index = items.indexOf(document.activeElement as HTMLElement);
    const next = { ArrowDown: index + 1, ArrowUp: index - 1 + items.length, Home: 0, End: items.length - 1 }[event.key];
    if (event.key === "Escape" || event.key === "Tab") close();
    else if (next === undefined) return;
    else items[next % items.length]?.focus();
    event.preventDefault();
  };
  const item: Item = (label, run) => (
    <button
      type="button"
      role="menuitem"
      tabIndex={-1}
      onClick={() => {
        close();
        run();
      }}
    >
      {label}
    </button>
  );
  return (
    <div ref={place} className="more" onKeyDown={keyDown}>
      <button
        type="button"
        className="icon"
        aria-label="More"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <Ellipsis aria-hidden />
      </button>
      {open && (
        <div role="menu" aria-label="More">
          {children(item)}
        </div>
      )}
    </div>
  );
};
