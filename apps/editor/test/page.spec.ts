import { PNG_DATA_URL } from "../../web/e2e/editor";
import { type Editor2, expect, test } from "./version-2";

const source = (editor: Editor2) => editor.page.getByRole("tabpanel");

test("title and text are one page for the keyboard", async ({ editor, page }) => {
  await editor.setContent("<p>first line</p><p>second</p>");
  await editor.pageTitle.fill("");
  await editor.type("My page");
  await page.keyboard.press("Enter");
  await expect(editor.surface).toBeFocused();
  await editor.type("The ");
  expect(await editor.blocks()).toEqual(["paragraph: The first line", "paragraph: second"]);
  await page.keyboard.press("ArrowUp");
  await expect(editor.pageTitle).toBeFocused();
  await editor.type("!");
  await expect(editor.pageTitle).toHaveValue("My page!");
  await page.keyboard.press("ArrowDown");
  await expect(editor.surface).toBeFocused();
});

test("the title is saved with the page, and long ones wrap", async ({ editor, page }) => {
  const long = "A rather long title that will not fit on one line of the page, however wide it is";
  const height = async () => (await editor.pageTitle.boundingBox())?.height ?? 0;
  const before = await height();
  await editor.pageTitle.fill(long);
  expect(await height()).toBeGreaterThan(before * 1.5);
  await page.reload();
  await editor.ready();
  await expect(editor.pageTitle).toHaveValue(long);
});

test("a click below the text goes on writing there", async ({ editor, page }) => {
  await editor.setContent({
    type: "doc",
    content: [{ type: "codeBlock", content: [{ type: "text", text: "code" }] }],
  });
  const box = await editor.codeBlock.boundingBox();
  if (!box) throw new Error("no code");
  await page.mouse.click(box.x + 40, box.y + box.height + 60);
  await editor.type("after");
  expect(await editor.blocks()).toEqual(["codeBlock: code", "paragraph: after"]);
  await page.mouse.click(box.x + 40, box.y + box.height + 160);
  await page.mouse.click(box.x + 40, box.y + box.height + 160);
  await editor.type("end");
  expect(await editor.blocks()).toEqual(["codeBlock: code", "paragraph: after", "paragraph: end"]);
});

test("the first click on an image or a divider leaves the page where it is", async ({ editor, page }) => {
  const lines = Array.from({ length: 30 }, (_, i) => ({
    type: "paragraph",
    content: [{ type: "text", text: `${i}` }],
  }));
  for (const block of [
    { type: "image", attrs: { src: PNG_DATA_URL, width: 200, height: 100 } },
    { type: "horizontalRule" },
  ]) {
    await editor.setContent({ type: "doc", content: [...lines, block, ...lines] });
    await page.evaluate(() => {
      (document.activeElement as HTMLElement).blur();
      document.querySelector(".vats-content :is(img, hr)")?.scrollIntoView({ block: "center" });
    });
    const before = await page.evaluate(() => window.scrollY);
    expect(before).toBeGreaterThan(300);
    await editor.surface.locator("img, hr").click();
    await expect(editor.surface.locator(".ProseMirror-selectednode")).toHaveCount(1);
    await page.waitForTimeout(200);
    expect(await page.evaluate(() => window.scrollY), block.type).toBe(before);
  }
});

test("the arrow key leads out of code at the end of the page", async ({ editor, page }) => {
  await editor.setContent({
    type: "doc",
    content: [{ type: "codeBlock", content: [{ type: "text", text: "code" }] }],
  });
  await editor.caret({ in: "code" });
  await page.keyboard.press("ArrowDown");
  await editor.type("after");
  expect(await editor.blocks()).toEqual(["codeBlock: code", "paragraph: after"]);
});

test("a failed save can be tried again, and never claims to be done", async ({ editor, page }) => {
  await page.evaluate(() => {
    const { setItem } = Storage.prototype;
    Object.assign(window, { full: true });
    Storage.prototype.setItem = function (key, value) {
      if (key === "vats-page" && (window as unknown as { full: boolean }).full) throw new DOMException("full");
      setItem.call(this, key, value);
    };
  });
  await editor.setContent("<p>kept</p>");
  await expect(page.getByText("Not saved")).toBeVisible();
  await expect(editor.savedNote).toHaveCount(0);
  await editor.type(" and more");
  await expect(page.getByText("Not saved")).toBeVisible();
  await page.evaluate(() => Object.assign(window, { full: false }));
  await editor.button("Try again").click();
  await expect(editor.savedNote).toBeVisible();
  await page.reload();
  await editor.ready();
  expect(await editor.blocks()).toEqual(["paragraph: kept and more"]);
});

test("opens what version 1 saved", async ({ editor, page }) => {
  await page.evaluate(() => {
    localStorage.removeItem("vats-page");
    const doc = {
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [
            {
              type: "text",
              marks: [{ type: "highlight", attrs: { color: "var(--novel-highlight-blue)" } }],
              text: "old",
            },
          ],
        },
      ],
    };
    localStorage.setItem("novel-content", JSON.stringify(doc));
  });
  await page.reload();
  await editor.ready();
  expect(await editor.blocks()).toEqual(["paragraph: old"]);
  await expect(editor.surface.locator('mark[data-color="blue"]')).toHaveText("old");
});

test("counts words in many languages", async ({ editor, page }) => {
  await editor.lines("one two, three-four isn't", "", "三个字");
  await expect(page.locator(".status")).toContainText(/\d+ words/);
  await editor.lines("just four words here");
  await expect(page.locator(".status")).toContainText("4 words");
});

test("the source follows the page, and never changes it", async ({ editor, page }) => {
  await editor.setContent("<h2>Title</h2><p>some <strong>bold</strong> text</p>");
  const before = await editor.json();
  await editor.show("Split Inspector");
  await expect(source(editor)).toHaveText("## Title\n\nsome **bold** text");
  await page.getByRole("tab", { name: "Markdown" }).focus();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("tab", { name: "HTML" })).toBeFocused();
  await expect(source(editor)).toContainText("<strong>bold</strong>");
  await page.getByRole("tab", { name: "JSON" }).click();
  await expect(source(editor)).toContainText('"type": "heading"');
  expect(await editor.json()).toEqual(before);
  await page.getByRole("tab", { name: "Markdown" }).click();
  await editor.caret("end");
  await editor.type("!");
  await expect(source(editor)).toHaveText("## Title\n\nsome **bold** text!");
  await editor.button("Close source").click();
  await expect(source(editor)).toHaveCount(0);
});

test("downloads the page under its title, and opens it again", async ({ editor, page }) => {
  await editor.setContent("<h2>Part</h2><ul><li>one</li></ul>");
  await editor.pageTitle.fill("My notes: 1/2");
  const saving = page.waitForEvent("download");
  await editor.button("More").click();
  await editor.item("Download Markdown").click();
  const file = await saving;
  // Playwright's WebKit writes the spaces as underscores. Safari does not.
  expect(file.suggestedFilename().replaceAll("_", " ")).toBe("My notes- 1-2.md");
  const path = await file.path();
  await editor.setContent("<p>something else</p>");
  const chooser = page.waitForEvent("filechooser");
  await editor.button("More").click();
  await editor.item("Open Markdown or HTML").click();
  await (await chooser).setFiles({
    name: "Back.md",
    mimeType: "text/markdown",
    buffer: (await import("node:fs")).readFileSync(path),
  });
  await expect(editor.pageTitle).toHaveValue("Back");
  expect(await editor.blocks()).toEqual(["heading: Part", "bulletList: one"]);
});

test("reading hides every control and changes nothing", async ({ editor, page }) => {
  await editor.setContent({
    type: "doc",
    content: [
      {
        type: "taskList",
        content: [
          {
            type: "taskItem",
            attrs: { checked: false },
            content: [{ type: "paragraph", content: [{ type: "text", text: "to do" }] }],
          },
        ],
      },
    ],
  });
  await editor.show("Preview");
  await editor.surface.getByText("to do").hover();
  await page.waitForTimeout(100);
  await expect(editor.dragHandle).toHaveCount(0);
  await editor.surface.getByRole("checkbox").click({ force: true });
  await expect(editor.surface.getByRole("checkbox")).not.toBeChecked();
  await expect(editor.pageTitle).toHaveCount(0);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Start here");
  await editor.show("Editor");
  await editor.surface.getByRole("checkbox").click();
  await expect(editor.surface.getByRole("checkbox")).toBeChecked();
  expect(await editor.nodes("taskItem")).toMatchObject([{ attrs: { checked: true } }]);
});

test("finds and replaces words", async ({ editor, page }) => {
  await editor.setContent("<p>One line, one LINE</p><p>two lines</p>");
  await editor.caret("start");
  await page.keyboard.press("ControlOrMeta+f");
  const bar = page.getByRole("search");
  const field = bar.getByRole("textbox", { name: "Find" });
  await expect(field).toBeFocused();
  await editor.type("line");
  await expect(bar.locator("output")).toHaveText("1 of 3");
  await page.keyboard.press("Enter");
  await expect(bar.locator("output")).toHaveText("2 of 3");
  await page.keyboard.press("Shift+Enter");
  await expect(bar.locator("output")).toHaveText("1 of 3");
  await editor.button("Whole words").click();
  await expect(bar.locator("output")).toHaveText(/of 2$/);
  await editor.button("Match case").click();
  await expect(bar.locator("output")).toHaveText("1 of 1");
  await editor.button("Match case").click();
  await bar.getByRole("button", { name: "Replace" }).first().click();
  await bar.getByRole("textbox", { name: "Replace with" }).fill("row");
  await bar.getByRole("button", { name: "Replace all" }).click();
  expect(await editor.blocks()).toEqual(["paragraph: One row, one row", "paragraph: two lines"]);
  await expect(bar.locator("output")).toHaveText("No results");
  await page.keyboard.press("Escape");
  await expect(bar).toHaveCount(0);
  await expect(editor.surface).toBeFocused();
  await page.keyboard.press("ControlOrMeta+z");
  expect(await editor.blocks()).toEqual(["paragraph: One line, one LINE", "paragraph: two lines"]);
});

test("code has a language, line numbers and a copy button", async ({ editor, page, browserName }) => {
  await editor.setContent({
    type: "doc",
    content: [{ type: "codeBlock", content: [{ type: "text", text: "const a = 1;\nlet b;" }] }],
  });
  await expect(editor.codeBlock.locator(".hljs-keyword")).toHaveCount(0);
  await editor.codeBlock.getByRole("combobox", { name: "Language" }).selectOption({ label: "JavaScript" });
  await expect(editor.codeBlock.locator(".hljs-keyword")).toHaveCount(2);
  await editor.codeBlock.hover();
  await editor.button("Line numbers").click();
  await expect(editor.codeBlock.locator(".vats-code-lines")).toHaveText("1\n2");
  expect(await editor.nodes("codeBlock")).toMatchObject([{ attrs: { language: "javascript", showLineNumbers: true } }]);
  if (browserName !== "chromium") return;
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await editor.button("Copy code").click();
  await expect(editor.codeBlock.getByText("Copied")).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("const a = 1;\nlet b;");
});

test("dark and light follow the reader, and the choice is kept", async ({ editor, page }) => {
  const background = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  const paper = () =>
    editor.surface.evaluate((surface) => getComputedStyle(surface.closest(".vats-editor") ?? surface).backgroundColor);
  const light = await background();
  await editor.button("Dark colors").click();
  expect(await background()).not.toBe(light);
  expect(await paper()).toBe(await background());
  await page.reload();
  await editor.ready();
  await expect(editor.button("Light colors")).toBeVisible();
  expect(await background()).not.toBe(light);
});

test("skipping blocks out of sight changes nothing that can be seen", async ({ editor }) => {
  const sizes = () =>
    editor.surface.evaluate((surface) =>
      Array.from(surface.children, (block) => {
        const { top, height } = block.getBoundingClientRect();
        return [Math.round(top + scrollY), Math.round(height)];
      }),
    );
  await editor.surface.locator(".vats-math .katex").waitFor();
  await editor.surface.locator("img").scrollIntoViewIfNeeded();
  await editor.surface.locator(".hljs-keyword").first().waitFor();
  const before = await sizes();
  await editor.surface.evaluate((surface) => surface.classList.add("vats-long"));
  for (const block of await editor.surface.locator("> *").all()) await block.scrollIntoViewIfNeeded();
  expect(await sizes()).toEqual(before);
});

test("finds and shows words far away in a long page", async ({ editor, page }) => {
  await editor.setContent(`<p>start</p>${"<p>filler that takes some lines on a phone</p>".repeat(400)}<h2>needle</h2>`);
  await expect(editor.surface).toHaveClass(/vats-long/);
  await editor.caret("start");
  await page.keyboard.press("ControlOrMeta+f");
  await editor.type("needle");
  await expect(editor.surface.getByRole("heading")).toBeInViewport({ ratio: 1 });
  await page.keyboard.press("Escape");
  await page.keyboard.press("End");
  await editor.type(" found");
  await expect(editor.surface.getByRole("heading")).toHaveText("needle found");
  await expect(editor.surface.getByRole("heading")).toBeInViewport({ ratio: 1 });
});
