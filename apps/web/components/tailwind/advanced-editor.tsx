"use client";

import { defaultEditorContent } from "@/lib/content";
import {
  EditorBubble,
  EditorCommand,
  EditorCommandEmpty,
  EditorCommandItem,
  EditorCommandList,
  EditorContent,
  type EditorInstance,
  EditorRoot,
  ImageResizer,
  type JSONContent,
  getAllContent,
  handleImageDrop,
  handleImagePaste,
} from "@vats-editor/core";
import hljs from "highlight.js/lib/common";
import { useEffect, useState } from "react";
import { useDebouncedCallback } from "use-debounce";
import { defaultExtensions } from "./extensions";
import { uploadFn } from "./image-upload";
import { ColorSelector } from "./selectors/color-selector";
import { LinkSelector } from "./selectors/link-selector";
import { MathSelector } from "./selectors/math-selector";
import { NodeSelector } from "./selectors/node-selector";
import { TextButtons } from "./selectors/text-buttons";
import { slashCommand, suggestionItems } from "./slash-command";
import { Separator } from "./ui/separator";

const extensions = [...defaultExtensions, slashCommand];

const STORAGE_KEY = "vats-content";
const LEGACY_STORAGE_KEY = "novel-content";

const loadContent = (): JSONContent => {
  try {
    const saved = window.localStorage.getItem(STORAGE_KEY) ?? window.localStorage.getItem(LEGACY_STORAGE_KEY);
    return saved ? JSON.parse(saved) : defaultEditorContent;
  } catch {
    return defaultEditorContent;
  }
};

/** Returns whether the browser accepted the document. It refuses when storage is full or turned off. */
const saveContent = (json: JSONContent): boolean => {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(json));
    return true;
  } catch {
    return false;
  }
};

export const clearSavedContent = () => {
  try {
    window.localStorage.removeItem(STORAGE_KEY);
    window.localStorage.removeItem(LEGACY_STORAGE_KEY);
  } catch {
    // Storage is turned off, so nothing was saved either.
  }
};

const highlightCodeBlocks = (html: string) => {
  const doc = new DOMParser().parseFromString(html, "text/html");
  for (const element of doc.querySelectorAll<HTMLElement>("pre code")) hljs.highlightElement(element);
  return doc.body.innerHTML;
};

export type SaveStatus = "Saved" | "Saving" | "Unsaved";

export interface EditorUpdatePayload {
  jsonString: string;
  markdown: string;
  html: string;
  words: number;
  chars: number;
}

interface TailwindAdvancedEditorProps {
  editable?: boolean;
  className?: string;
  onEditorUpdate?: (payload: EditorUpdatePayload) => void;
  onSaveStatusChange?: (status: SaveStatus) => void;
}

export const TailwindAdvancedEditor: React.FC<TailwindAdvancedEditorProps> = ({
  editable = true,
  className,
  onEditorUpdate,
  onSaveStatusChange,
}) => {
  const [content, setContent] = useState<JSONContent | null>(null);
  const [openNode, setOpenNode] = useState(false);
  const [openColor, setOpenColor] = useState(false);
  const [openLink, setOpenLink] = useState(false);

  const publish = (editor: EditorInstance) => {
    onEditorUpdate?.({
      jsonString: JSON.stringify(editor.getJSON(), null, 2),
      markdown: getAllContent(editor),
      html: highlightCodeBlocks(editor.getHTML()),
      words: editor.storage.characterCount?.words?.() || 0,
      chars: editor.storage.characterCount?.characters?.() || 0,
    });
  };

  const save = useDebouncedCallback((editor: EditorInstance) => {
    onSaveStatusChange?.(saveContent(editor.getJSON()) ? "Saved" : "Unsaved");
    publish(editor);
  }, 400);

  // Browser storage only exists after the page has loaded, so the server renders no document.
  useEffect(() => setContent(loadContent()), []);

  // Closing the tab must not lose what was typed since the last save.
  useEffect(() => {
    const saveNow = () => save.flush();
    window.addEventListener("pagehide", saveNow);
    return () => window.removeEventListener("pagehide", saveNow);
  }, [save]);

  if (!content) return null;

  return (
    <div className={`relative w-full ${className || ""}`}>
      <EditorRoot>
        <EditorContent
          initialContent={content}
          extensions={extensions}
          editable={editable}
          // No `backdrop-blur` here: it would offset the drag handle, which is placed relative to the window.
          className="relative min-h-[500px] w-full rounded-xl border border-border/70 bg-card/80 p-6 sm:p-10 shadow-sm transition-all focus-within:shadow-md"
          editorProps={{
            handlePaste: (view, event) => handleImagePaste(view, event, uploadFn),
            handleDrop: (view, event, _slice, moved) => handleImageDrop(view, event, moved, uploadFn),
            attributes: {
              class:
                "prose prose-lg dark:prose-invert prose-headings:font-semibold focus:outline-none max-w-full min-h-[400px]",
            },
          }}
          onUpdate={({ editor }) => {
            onSaveStatusChange?.("Saving");
            save(editor);
          }}
          onCreate={({ editor }) => publish(editor)}
          slotAfter={<ImageResizer />}
        >
          {/* Notion-style Slash Command Palette */}
          {editable && (
            <EditorCommand className="z-50 h-auto max-h-[330px] overflow-y-auto rounded-lg border border-border/80 bg-background/95 backdrop-blur-md px-1 py-1.5 shadow-xl transition-all">
              <EditorCommandEmpty className="px-3 py-2 text-xs text-muted-foreground">
                No matching commands
              </EditorCommandEmpty>
              <EditorCommandList>
                {suggestionItems.map((item) => (
                  <EditorCommandItem
                    value={item.title}
                    keywords={item.searchTerms}
                    onCommand={(val) => item.command(val)}
                    className="flex w-full items-center space-x-2.5 rounded-md px-2 py-1.5 text-left text-xs hover:bg-accent aria-selected:bg-accent cursor-pointer transition-colors"
                    key={item.title}
                  >
                    <div className="flex h-8 w-8 items-center justify-center rounded-md border border-border/60 bg-muted/50 text-foreground">
                      {item.icon}
                    </div>
                    <div>
                      <p className="font-medium text-foreground">{item.title}</p>
                      <p className="text-[11px] text-muted-foreground">{item.description}</p>
                    </div>
                  </EditorCommandItem>
                ))}
              </EditorCommandList>
            </EditorCommand>
          )}

          {/* Floating Bubble Menu on selection */}
          {editable && (
            <EditorBubble className="flex w-fit max-w-[90vw] flex-wrap overflow-hidden rounded-lg border border-border/80 bg-background/95 backdrop-blur-md shadow-2xl p-0.5 animate-in fade-in zoom-in-95 duration-100">
              <NodeSelector open={openNode} onOpenChange={setOpenNode} />
              <Separator orientation="vertical" className="h-6 mx-0.5" />
              <LinkSelector open={openLink} onOpenChange={setOpenLink} />
              <Separator orientation="vertical" className="h-6 mx-0.5" />
              <MathSelector />
              <Separator orientation="vertical" className="h-6 mx-0.5" />
              <TextButtons />
              <Separator orientation="vertical" className="h-6 mx-0.5" />
              <ColorSelector open={openColor} onOpenChange={setOpenColor} />
            </EditorBubble>
          )}
        </EditorContent>
      </EditorRoot>
    </div>
  );
};

export default TailwindAdvancedEditor;
