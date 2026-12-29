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

  /** Puts the cursor into the text block that reads exactly this, at the end unless told otherwise. */
  async cursorIn(text: string, offset = text.length) {
    const pos = await this.page.evaluate((text) => {
      let found = -1;
      window.lab.linked.view.state.doc.descendants((node, pos) => {
        if (node.isTextblock && node.textContent === text) found = pos + 1;
      });
      return found;
    }, text);
    if (pos < 0) throw new Error(`No block reads "${text}"`);
    await this.select(pos + offset);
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

  /** The whole page with its lists and quotes, such as `- item` with what it holds indented below. */
  outline() {
    return this.page.evaluate(() => {
      const { doc } = window.lab.linked.view.state;
      const lines: string[] = [];
      const marks: Record<string, string> = { bulletList: "- ", heading: "# ", codeBlock: "` " };
      const visit = (parent: typeof doc, indent: string) =>
        parent.forEach((block, _pos, index) => {
          const name = block.type.name;
          if (name.endsWith("List")) {
            block.forEach((item, _pos, i) => {
              const box = item.attrs.checked ? "[x] " : "[ ] ";
              const mark = marks[name] ?? (name === "taskList" ? box : `${block.attrs.start + i}. `);
              lines.push(`${indent}${mark}${item.firstChild?.textContent}`);
              visit(item, `${indent}  `);
            });
          } else if (name === "blockquote") {
            lines.push(`${indent}>`);
            visit(block, `${indent}  `);
          } else if (index > 0 || !parent.type.name.endsWith("Item")) {
            lines.push(indent + (block.isTextblock ? (marks[name] ?? "") + block.textContent : `<${name}>`));
          }
        });
      visit(doc, "");
      return lines.join("\n");
    });
  }

  /** The ids of all blocks, in the order of the page. */
  ids() {
    return this.page.evaluate(() => {
      const ids: string[] = [];
      window.lab.linked.view.state.doc.descendants((node) => {
        if (node.attrs.id) ids.push(node.attrs.id);
      });
      return ids;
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
