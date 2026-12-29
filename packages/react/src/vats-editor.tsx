import { Editor, type LinkedEditorOptions } from "@vats-editor/engine";
import type { Node } from "prosemirror-model";
import { Selection } from "prosemirror-state";
import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import { type BlockChoice, blockChoices, searchBlocks } from "./blocks";
import { EditorContext, EditorProvider, useOverlay } from "./context";
import { isTouch } from "./dom";
import { BlockHandle } from "./menus/block-handle";
import { BlockMenu } from "./menus/block-menu";
import { FindBar } from "./menus/find-bar";
import { AltForm, EmbedForm, EquationForm } from "./menus/forms";
import { ImageBar } from "./menus/image-bar";
import { LinkCard, LinkForm } from "./menus/link";
import { SlashMenu } from "./menus/slash-menu";
import { Dock, Toolbar, focusToolbar, openLink } from "./menus/toolbar";
import { heldSelection } from "./plugins/held-selection";
import { codeHighlight } from "./plugins/highlight";
import { links } from "./plugins/links";
import { pageBehavior } from "./plugins/page";
import { placeholder } from "./plugins/placeholder";
import { type SlashKeys, slashTrigger } from "./plugins/slash";
import { type Upload, Uploads, asDataUrl } from "./plugins/uploads";
import { selectionAnchor } from "./selection";
import { CodeView } from "./views/code-view";
import { EmbedView } from "./views/embed-view";
import { imageView } from "./views/image-view";
import { MathView } from "./views/math-view";
import { TaskView } from "./views/task-view";

type Wasm = LinkedEditorOptions["wasm"];

export interface VatsEditorProps {
  /** A saved document. Only read when the editor appears; give it another `key` to start over. */
  content?: unknown;
  /** Where the two compiled files are. The converter is only fetched once it is needed. */
  assets: { engine: Wasm; converter: Wasm };
  editable?: boolean;
  /** The heading above the page. It is not part of the document. Leave it out for a page without one. */
  title?: string;
  onTitleChange?: (title: string) => void;
  /** What an empty line says. */
  placeholder?: string;
  /** The name of the page for screen readers. */
  label?: string;
  /** Called after every change of the document. */
  onChange?: (editor: Editor) => void;
  onReady?: (editor: Editor) => void;
  /** Stores an image. Without it, images are kept inside the document. */
  upload?: Upload;
  /** The blocks to offer. The default is `blockChoices`. */
  blocks?: BlockChoice[];
  /** The address that leads to a block. The default is this page, followed by `#` and the id. */
  linkTo?: (id: string) => string;
  className?: string;
  /** Something else to show around the page. */
  children?: ReactNode;
}

const nodeViews = {
  codeBlock: (...[node, view, getPos]: Parameters<typeof imageView>) => new CodeView(node, view, getPos),
  image: imageView,
  taskItem: (node: Node) => new TaskView(node),
  math: (node: Node) => new MathView(node),
  youtube: (node: Node) => new EmbedView(node),
  twitter: (node: Node) => new EmbedView(node),
};

const hashLink = (id: string) => `${location.href.split("#")[0]}#${id}`;

export const VatsEditor = (props: VatsEditorProps) => {
  const { editable = true, title, className, children, blocks = blockChoices, linkTo = hashLink } = props;
  const root = useRef<HTMLDivElement>(null);
  const place = useRef<HTMLDivElement>(null);
  const titleRef = useRef<HTMLTextAreaElement>(null);
  const slashKeys = useRef<SlashKeys | null>(null);
  const latest = useRef(props);
  latest.current = props;
  const [context, setContext] = useState<EditorContext | null>(null);
  const [notice, setNotice] = useState("");

  useEffect(() => {
    if (!place.current || !root.current) return;
    const { content, assets, label = "Page" } = latest.current;
    let current: EditorContext | null = null;
    const uploads = new Uploads(
      () => latest.current.upload ?? asDataUrl,
      (error) => console.error("Uploading failed", error),
    );
    const editor: Editor = new Editor(place.current, {
      content,
      wasm: assets.engine,
      converter: () => assets.converter,
      plugins: [
        slashTrigger(slashKeys, (query) => searchBlocks(latest.current.blocks ?? blockChoices, query).length > 0),
        uploads.plugin,
        links(),
        ...pageBehavior({
          link: () => Boolean(current && editor.view.editable && openLink(current)),
          blockMenu: () => {
            if (!editor.view.editable) return false;
            current?.open({ kind: "block", anchor: selectionAnchor(editor.view) });
            return true;
          },
          find: (replace) => current?.open({ kind: "find", replace }),
          toolbar: () => Boolean(root.current && focusToolbar(root.current)),
          equation: (pos) => current?.open({ kind: "equation", pos }),
          above: () => {
            const field = titleRef.current;
            field?.focus();
            field?.setSelectionRange(field.value.length, field.value.length);
            return Boolean(field);
          },
        }),
        placeholder(() => latest.current.placeholder ?? "Write, or type / for blocks"),
        heldSelection(),
        codeHighlight(),
      ],
      onChange: (state) => {
        if (!current) return;
        current.changed();
        if (state.doc !== doc) {
          doc = state.doc;
          latest.current.onChange?.(editor);
        }
      },
      onRestart: (reason) => {
        console.error("The engine started over from the page", reason);
        setNotice("Undo starts over from here. Your text is safe.");
      },
      props: {
        editable: () => latest.current.editable ?? true,
        attributes: ({ doc }) => ({
          class: doc.childCount > 100 ? "vats-content vats-long" : "vats-content",
          role: "textbox",
          "aria-multiline": "true",
          "aria-label": label,
          "aria-readonly": String(!(latest.current.editable ?? true)),
        }),
        nodeViews,
        // Room for the tools above the keyboard of a phone.
        scrollMargin: { top: 24, bottom: 72, left: 0, right: 0 },
        scrollThreshold: { top: 24, bottom: 72, left: 0, right: 0 },
      },
    });
    let { doc } = editor.view.state;
    current = new EditorContext(editor, uploads, root.current);
    editor.ready.catch((error) => {
      console.error("The engine did not load", error);
      setNotice("Some tools could not be loaded. You can still write.");
    });
    setContext(current);
    latest.current.onReady?.(editor);
    const { hash } = location;
    if (hash.length > 1) {
      const block = editor.view.dom.querySelector(`[data-id="${CSS.escape(decodeURIComponent(hash.slice(1)))}"]`);
      block?.scrollIntoView({ block: "center" });
      block?.classList.add("vats-linked");
      setTimeout(() => block?.classList.remove("vats-linked"), 2500);
    }
    return () => {
      setContext(null);
      editor.destroy();
    };
  }, []);

  useEffect(() => {
    if (!context) return;
    context.close({ focus: false });
    // Draws the page again, now with or without its controls.
    const { view } = context;
    view.setProps({ editable: () => editable, nodeViews: { ...nodeViews } });
  }, [context, editable]);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(""), 4000);
    return () => clearTimeout(timer);
  }, [notice]);

  // A title can have several lines on a narrow screen.
  useLayoutEffect(() => {
    const field = titleRef.current;
    if (!field) return;
    const fit = () => {
      field.style.height = "0";
      field.style.height = `${field.scrollHeight}px`;
    };
    fit();
    const observer = new ResizeObserver(([entry]) => {
      if (entry && entry.contentRect.width !== width) {
        width = entry.contentRect.width;
        fit();
      }
    });
    let width = field.clientWidth;
    observer.observe(field);
    return () => observer.disconnect();
  }, [title, editable]);

  return (
    <div ref={root} className={`vats-editor ${className ?? ""}`}>
      <div className="vats-page">
        {title !== undefined && (
          <h1 className="vats-title">
            {editable ? (
              <textarea
                ref={titleRef}
                rows={1}
                value={title}
                placeholder="Untitled"
                aria-label="Title"
                spellCheck
                onChange={(event) => props.onTitleChange?.(event.target.value.replace(/\s*\n\s*/g, " "))}
                onKeyDown={(event) => {
                  const { selectionEnd, value } = event.currentTarget;
                  const leaves = event.key === "Enter" || (event.key === "ArrowDown" && selectionEnd === value.length);
                  if (!leaves || event.nativeEvent.isComposing || !context) return;
                  event.preventDefault();
                  const { view } = context;
                  view.dispatch(view.state.tr.setSelection(Selection.atStart(view.state.doc)));
                  view.focus();
                }}
              />
            ) : (
              title || "Untitled"
            )}
          </h1>
        )}
        <div ref={place} className="vats-place" />
        {context && editable && (
          <EditorProvider value={context}>
            <BlockHandle />
          </EditorProvider>
        )}
      </div>
      {context && (
        <EditorProvider value={context}>
          <Menus editable={editable} choices={blocks} slashKeys={slashKeys} linkTo={linkTo} notify={setNotice} />
          {children}
        </EditorProvider>
      )}
      <output className="vats-notice" data-shown={notice ? "" : undefined}>
        {notice}
      </output>
    </div>
  );
};

interface MenusProps {
  editable: boolean;
  choices: BlockChoice[];
  slashKeys: { current: SlashKeys | null };
  linkTo(id: string): string;
  notify(message: string): void;
}

const Menus = ({ editable, choices, slashKeys, linkTo, notify }: MenusProps) => {
  const overlay = useOverlay();
  const find = overlay?.kind === "find" && <FindBar replace={overlay.replace} />;
  if (!editable) return find || null;
  return (
    <>
      <SlashMenu choices={choices} keys={slashKeys} />
      {isTouch() ? <Dock choices={choices} /> : <Toolbar choices={choices} />}
      <LinkCard />
      <ImageBar />
      {find}
      {overlay?.kind === "block" && (
        <BlockMenu anchor={overlay.anchor} choices={choices} linkTo={linkTo} notify={notify} />
      )}
      {overlay?.kind === "link" && <LinkForm range={overlay.range} />}
      {overlay?.kind === "embed" && <EmbedForm type={overlay.type} />}
      {overlay?.kind === "equation" && <EquationForm pos={overlay.pos} />}
      {overlay?.kind === "alt" && <AltForm pos={overlay.pos} />}
    </>
  );
};
