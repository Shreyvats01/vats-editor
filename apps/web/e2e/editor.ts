import { type Page, test as base, expect } from "@playwright/test";

// biome-ignore lint/suspicious/noExplicitAny: the page exposes the live editor instance untyped
type LiveEditor = any;

type Json = { type: string; text?: string; attrs?: Record<string, unknown>; content?: Json[] };

export const PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
export const PNG_DATA_URL = `data:image/png;base64,${PNG_BASE64}`;

interface ClipboardFile {
  name: string;
  type?: string;
}

/**
 * Everything the tests need to know about the editor's internals lives here, so
 * the same specs can run against a different engine by changing this file only.
 */
export class EditorPage {
  constructor(readonly page: Page) {}

  get surface() {
    return this.page.locator(".ProseMirror");
  }
  get slashMenu() {
    return this.page.locator("[data-slash-command]");
  }
  get selectedCommand() {
    return this.slashMenu.locator('[cmdk-item][aria-selected="true"] p').first();
  }
  get dragHandle() {
    return this.page.locator(".drag-handle");
  }
  get resizeHandle() {
    return this.page.locator(".moveable-control.moveable-e");
  }
  get uploadPlaceholder() {
    return this.page.locator(".img-placeholder");
  }

  async open() {
    await this.page.goto("/");
    await this.ready();
  }

  async ready() {
    await this.surface.waitFor();
    await this.page.waitForFunction(() => Boolean((document.querySelector(".ProseMirror") as LiveEditor)?.editor));
  }

  /** Replaces the document and waits until the caret is really in the editor. */
  async setContent(content: string | Json) {
    await this.page.evaluate((value) => {
      const { editor } = document.querySelector(".ProseMirror") as LiveEditor;
      editor.commands.setContent(value, { emitUpdate: true });
      editor.commands.focus("end");
    }, content);
    await expect(this.surface).toBeFocused();
    // Tiptap focuses on the next frame, so give the selection a moment to settle.
    await this.page.waitForTimeout(100);
  }

  async type(text: string) {
    await this.page.keyboard.type(text, { delay: 20 });
  }

  json(): Promise<Json> {
    return this.page.evaluate(() => (document.querySelector(".ProseMirror") as LiveEditor).editor.getJSON());
  }

  /** Top-level blocks as `type: text`, ignoring the empty paragraph kept at the end. */
  async blocks(): Promise<string[]> {
    const textOf = (node: Json): string => node.text ?? (node.content ?? []).map(textOf).join("");
    const blocks = ((await this.json()).content ?? []).map((node) => `${node.type}: ${textOf(node)}`);
    while (blocks.length > 1 && blocks[blocks.length - 1] === "paragraph: ") blocks.pop();
    return blocks;
  }

  async nodes(type: string): Promise<Json[]> {
    const found: Json[] = [];
    const visit = (node: Json) => {
      if (node.type === type) found.push(node);
      node.content?.forEach(visit);
    };
    visit(await this.json());
    return found;
  }

  async paste({ files = [], ...data }: { files?: ClipboardFile[] } & Record<string, unknown>) {
    // Browsers report caret moves up to a frame late. People never paste that fast, but this script does.
    await this.page.waitForTimeout(50);
    await this.page.evaluate(
      ({ files, data, png }) => {
        const clipboardData = new DataTransfer();
        for (const file of files) {
          const bytes = Uint8Array.from(atob(png), (char) => char.charCodeAt(0));
          clipboardData.items.add(new File([bytes], file.name, { type: file.type ?? "image/png" }));
        }
        for (const [type, value] of Object.entries(data)) clipboardData.setData(type, String(value));
        document
          .querySelector(".ProseMirror")
          ?.dispatchEvent(new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }));
      },
      { files, data, png: PNG_BASE64 },
    );
  }
}

export const test = base.extend<{ editor: EditorPage }>({
  editor: async ({ page }, use) => {
    // Tests must not depend on third-party sites such as embeds and analytics.
    await page.route(
      (url) => url.hostname !== "localhost",
      (route) => route.abort(),
    );
    const editor = new EditorPage(page);
    await editor.open();
    await use(editor);
  },
});

export { expect };
