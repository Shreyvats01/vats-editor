"use client";

import {
  PlaygroundHeader,
  type ViewMode,
} from "@/components/playground/playground-header";
import { PlaygroundInspector } from "@/components/playground/playground-inspector";
import { PlaygroundToolbar } from "@/components/playground/playground-toolbar";
import TailwindAdvancedEditor, {
  type EditorUpdatePayload,
  type SaveStatus,
  clearSavedContent,
} from "@/components/tailwind/advanced-editor";
import { cn } from "@/lib/utils";
import { useState } from "react";
import { toast } from "sonner";

export default function PlaygroundPage() {
  const [viewMode, setViewMode] = useState<ViewMode>("editor");
  const [editorKey, setEditorKey] = useState<number>(0);

  // Live document metrics & serialized content
  const [wordsCount, setWordsCount] = useState<number>(0);
  const [charsCount, setCharsCount] = useState<number>(0);
  const [markdownContent, setMarkdownContent] = useState<string>("");
  const [jsonContent, setJsonContent] = useState<string>("");
  const [htmlContent, setHtmlContent] = useState<string>("");
  const [saveStatus, setSaveStatus] = useState<SaveStatus>("Saved");

  const handleResetContent = () => {
    clearSavedContent();
    setSaveStatus("Saved");
    setEditorKey((prev) => prev + 1);
    toast.info("Reset canvas to master showcase document");
  };

  const handleEditorUpdate = (payload: EditorUpdatePayload) => {
    setWordsCount(payload.words);
    setCharsCount(payload.chars);
    setMarkdownContent(payload.markdown);
    setJsonContent(payload.jsonString);
    setHtmlContent(payload.html);
  };

  return (
    <div className="flex min-h-screen flex-col bg-background text-foreground selection:bg-primary/20 selection:text-foreground antialiased">
      {/* Top Navigation Bar */}
      <PlaygroundHeader
        viewMode={viewMode}
        onViewModeChange={setViewMode}
      />

      {/* Main Canvas Section */}
      <main className="flex-1 w-full max-w-7xl mx-auto px-3 sm:px-6 py-6 flex flex-col gap-4">
        {/* Floating Toolbar & Metrics */}
        <PlaygroundToolbar
          wordsCount={wordsCount}
          charsCount={charsCount}
          saveStatus={saveStatus}
          markdownContent={markdownContent}
          jsonContent={jsonContent}
          htmlContent={htmlContent}
          onResetContent={handleResetContent}
          isReadOnly={viewMode === "readonly"}
        />

        {/* The editor keeps its place in the tree in every view, so switching never recreates it. */}
        <div
          className={cn(
            "w-full flex-1",
            viewMode === "split" ? "grid grid-cols-1 lg:grid-cols-2 gap-4 items-start" : "max-w-4xl mx-auto",
          )}
        >
          <TailwindAdvancedEditor
            key={editorKey}
            className="min-w-0"
            editable={viewMode !== "readonly"}
            onEditorUpdate={handleEditorUpdate}
            onSaveStatusChange={setSaveStatus}
          />
          {viewMode === "split" && (
            <div className="w-full h-[calc(100vh-180px)] sticky top-20">
              <PlaygroundInspector markdown={markdownContent} json={jsonContent} html={htmlContent} />
            </div>
          )}
        </div>
      </main>
    </div>
  );
}
