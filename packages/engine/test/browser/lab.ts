import { type Page, test as base, expect } from "@playwright/test";

type Content = { type: string; attrs?: object; text?: string; marks?: { type: string }[]; content?: Content[] };

/** Drives the lab page, and checks after every test that page and engine still hold the same document. */
export class Lab {
  constructor(readonly page: Page) {}

  get surface() {
    return this.page.locator(".ProseMirror");
  }

  async open(content?: Content[]) {
    await this.page.goto("/");
    await this.load(content);
    await this.page.evaluate(() => window.lab.linked.ready);
  }

  async load(content?: Content[]) {
    await this.page.evaluate((content) => {
      window.lab.load(content && { type: "doc", content });
      window.lab.linked.view.focus();
    }, content);
  }

  type(text: string, delay = 15) {
    return this.page.keyboard.type(text, { delay });
  }

  /** Control, or Command on a Mac. */
  press(keys: string) {
    return this.page.keyboard.press(keys);
  }

  async select(from: number, to = from) {
    await this.page.evaluate(
      ([from, to]) => {
        const { view } = window.lab.linked;
        // The editor's own selection class is not on the page, so borrow it from the current selection.
        const selection = view.state.selection.constructor as unknown as {
          create(doc: unknown, from: number, to: number): typeof view.state.selection;
        };
        view.dispatch(view.state.tr.setSelection(selection.create(view.state.doc, from, to)));
        view.focus();
      },
      [from, to] as const,
    );
  }

  /** The document as short lines, such as `heading 2: some **bold** words`. */
  blocks() {
    return this.page.evaluate(() => {
      const lines: string[] = [];
      window.lab.linked.view.state.doc.forEach((block) => {
        let text = "";
        block.forEach((node) => {
          const words = node.isText ? node.text : "<br>";
          text += node.marks.length ? `**${words}**` : words;
        });
        const level = block.type.name === "heading" ? ` ${block.attrs.level}` : "";
        lines.push(`${block.type.name}${level}: ${text}`);
      });
      return lines;
    });
  }

  selection() {
    return this.page.evaluate(() => {
      const { anchor, head } = window.lab.linked.view.state.selection;
      return [anchor, head];
    });
  }

  restarts() {
    return this.page.evaluate(() => window.lab.restarts);
  }

  async expectInStep() {
    await expect.poll(() => this.page.evaluate(() => window.lab.linked.inStep())).toBe(true);
  }
}

export const test = base.extend<{ lab: Lab }>({
  lab: async ({ page }, use) => {
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const lab = new Lab(page);
    await use(lab);
    await lab.expectInStep();
    expect(errors).toEqual([]);
  },
});

export { expect };
export const p = (text = "") => ({ type: "paragraph", ...(text && { content: [{ type: "text", text }] }) });
