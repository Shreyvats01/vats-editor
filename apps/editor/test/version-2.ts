import type { Page } from "@playwright/test";
import type { Editor } from "@vats-editor/react";
import { type ClipboardFile, EditorPage, type Json, PNG_BASE64, test as base, expect } from "../../web/e2e/editor";

declare global {
  interface Window {
    vats: Editor;
  }
}

/** Drives version 2. The specs of version 1 use it as well, through the names they know. */
export class Editor2 extends EditorPage {
  override readonly sample = "This page is yours to change";

  override get slashMenu() {
    return this.page.getByRole("listbox", { name: "Blocks" });
  }
  override get selectedCommand() {
    return this.slashMenu.locator('[aria-selected="true"] span').first();
  }
  override get dragHandle() {
    return this.page.locator(".vats-grip");
  }
  override get resizeHandle() {
    return this.page.locator('.vats-image-handle[data-side="right"]');
  }
  override get uploadPlaceholder() {
    return this.page.locator('.vats-upload[data-state="uploading"]');
  }
  override get uploadError() {
    return this.page.getByText(/^Could not upload/);
  }
  override get codeBlock() {
    return this.page.locator(".vats-code");
  }
  override get savedNote() {
    return this.page.getByText("Saved", { exact: true });
  }
  override get savingNote() {
    return this.page.getByText("Saving…");
  }
  override get previewNote() {
    return this.page.getByText("Reading", { exact: true });
  }
  get pageTitle() {
    return this.page.getByRole("textbox", { name: "Title" });
  }
  get toolbar() {
    return this.page.locator(".vats-toolbar, .vats-dock");
  }

  button(name: string) {
    return this.page.getByRole("button", { name, exact: true });
  }
  item(name: string) {
    return this.page.locator("[role^=menuitem]").filter({ hasText: name });
  }

  override title(command: Parameters<EditorPage["title"]>[0]) {
    return { Image: "Image", Youtube: "YouTube video", "To-do List": "To-do list", Code: "Code" }[command];
  }

  override async show(view: "Editor" | "Preview" | "Split Inspector") {
    const source = this.button("Source");
    const wantsSource = view === "Split Inspector";
    if ((await source.getAttribute("aria-pressed")) !== String(wantsSource)) await source.click();
    const change = this.button(view === "Preview" ? "Read" : "Edit");
    if (await change.count()) await change.click();
  }

  override async reset() {
    await this.button("More").click();
    await this.item("Start over").click();
  }
  override async copyHtml() {
    await this.button("More").click();
    await this.item("Copy as HTML").click();
  }

  override async ready() {
    await this.surface.waitFor();
    await this.page.waitForFunction(() => Boolean(window.vats));
    await this.page.evaluate(() => window.vats.ready);
  }

  override async setContent(content: string | Json) {
    await this.page.evaluate(async (value) => {
      const { vats } = window;
      if (typeof value === "string") await vats.import(value, "html");
      else {
        const { state } = vats.view;
        const doc = state.schema.nodeFromJSON(value);
        // As one step for undo, like opening a file.
        vats.view.dispatch(state.tr.replaceWith(0, state.doc.content.size, doc.content).setMeta("alone", true));
      }
      vats.view.focus();
    }, content);
    await expect(this.surface).toBeFocused();
    await this.caret("end");
  }

  /** One paragraph for each text. HTML would drop the empty ones. */
  lines(...texts: string[]) {
    const content = texts.map((text) => ({ type: "paragraph", ...(text && { content: [{ type: "text", text }] }) }));
    return this.setContent({ type: "doc", content });
  }

  /** Puts the cursor at the start or end of the page, or into the block that reads exactly this. */
  async caret(where: "start" | "end" | { in: string; at?: number }, until?: number) {
    // Just after focusing, ProseMirror takes a jump to the start for a mistake of Chrome, and undoes it.
    if (where === "start" || (typeof where === "object" && where.at === 0)) await this.page.waitForTimeout(200);
    await this.page.evaluate(
      ([where, until]) => {
        const { view } = window.vats;
        const { doc } = view.state;
        let from = where === "start" ? 0 : doc.content.size;
        if (typeof where === "object") {
          from = -1;
          doc.descendants((node, pos) => {
            if (node.isTextblock && node.textContent === where.in) from = pos + 1 + (where.at ?? node.content.size);
          });
          if (from < 0) throw new Error(`No block reads "${where.in}"`);
        }
        const range = document.createRange();
        const set = (pos: number, side: number) => view.domAtPos(pos, side);
        if (typeof where === "object") {
          const start = set(from, 1);
          const end = until === undefined ? start : set(from - (where.at ?? 0) + until, -1);
          range.setStart(start.node, start.offset);
          range.setEnd(end.node, end.offset);
        } else {
          range.selectNodeContents(view.dom);
          range.collapse(where === "start");
        }
        view.focus();
        const selection = getSelection();
        selection?.removeAllRanges();
        selection?.addRange(range);
      },
      [where, until] as const,
    );
    // The browser tells the editor on the next frame.
    await this.page.waitForTimeout(50);
  }

  /** Selects some words in the block that reads exactly this. */
  select(text: string, words = text) {
    const at = text.indexOf(words);
    return this.caret({ in: text, at }, at + words.length);
  }

  override json(): Promise<Json> {
    return this.page.evaluate(() => window.vats.view.state.doc.toJSON());
  }

  override async paste({ files = [], ...data }: { files?: ClipboardFile[] } & Record<string, unknown>) {
    await this.page.waitForTimeout(50);
    await this.page.evaluate(
      ({ files, data, png }) => {
        const clipboardData = new DataTransfer();
        for (const file of files) {
          const bytes = Uint8Array.from(atob(png), (char) => char.charCodeAt(0));
          clipboardData.items.add(new File([bytes], file.name, { type: file.type ?? "image/png" }));
        }
        for (const [type, value] of Object.entries(data)) clipboardData.setData(type, String(value));
        const event = new ClipboardEvent("paste", { bubbles: true, cancelable: true });
        // Firefox empties the clipboard of events that a script makes.
        Object.defineProperty(event, "clipboardData", { value: clipboardData });
        window.vats.view.dom.dispatchEvent(event);
      },
      { files, data, png: PNG_BASE64 },
    );
  }

  /** What the page holds has to be what the engine holds, whatever happened. */
  async check() {
    await expect.poll(() => this.page.evaluate(() => window.vats.linked.inStep())).toBe(true);
  }
}

/** The specs of version 1 get this version from the configuration. */
export const version = { create: (page: Page) => new Editor2(page) };

export const test = base.extend<{ editor: Editor2 }>({
  editor: async ({ page }, use) => {
    await page.route(
      (url) => url.hostname !== "localhost",
      (route) => route.abort(),
    );
    const problems: string[] = [];
    page.on("pageerror", (error) => problems.push(String(error.stack ?? error)));
    const editor = new Editor2(page);
    await editor.open();
    await use(editor);
    await editor.check();
    expect(problems).toEqual([]);
  },
});
export { expect };
