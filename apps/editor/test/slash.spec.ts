import { PNG_BASE64 } from "../../web/e2e/editor";
import { expect, test } from "./version-2";

test.beforeEach(({ editor }) => editor.lines("first", ""));

const options = (editor: { slashMenu: import("@playwright/test").Locator }) =>
  editor.slashMenu.getByRole("option").allInnerTexts();

test("groups the blocks, and puts those used last on top", async ({ editor, page }) => {
  await editor.type("/");
  await expect(editor.slashMenu.getByRole("group")).toHaveCount(4);
  await editor.type("quote");
  await page.keyboard.press("Enter");
  await editor.type("words");
  await page.keyboard.press("Enter");
  await editor.type("/");
  await expect(editor.slashMenu.getByRole("group").first()).toHaveAccessibleName("Recent");
  await expect(editor.selectedCommand).toHaveText("Quote");
});

test("a click chooses, and the cursor stays in the text", async ({ editor }) => {
  await editor.type("/");
  await editor.slashMenu.getByRole("option", { name: "Numbered list" }).click();
  await editor.type("one");
  expect(await editor.blocks()).toEqual(["paragraph: first", "orderedList: one"]);
  await expect(editor.surface).toBeFocused();
});

test("the arrow keys go around in both directions, and the choice stays in sight", async ({ editor, page }) => {
  await editor.type("/");
  await page.keyboard.press("ArrowUp");
  await expect(editor.selectedCommand).toHaveText("Post on X");
  await expect(editor.slashMenu.locator("[aria-selected=true]")).toBeInViewport({ ratio: 0.9 });
  await page.keyboard.press("ArrowDown");
  await expect(editor.selectedCommand).toHaveText("Text");
  await expect(editor.surface).toHaveAttribute("aria-activedescendant", /-0$/);
});

test("says when nothing fits, and leaves words with a slash alone", async ({ editor, page }) => {
  await editor.type("/zzz");
  await expect(editor.slashMenu.getByText("No block is called")).toBeVisible();
  await editor.type(" and more");
  await expect(editor.slashMenu).toHaveCount(0);
  await page.keyboard.press("Enter");
  await editor.type("and/or 1/2 http://a/b");
  await expect(editor.slashMenu).toHaveCount(0);
  expect(await editor.blocks()).toEqual([
    "paragraph: first",
    "paragraph: /zzz and more",
    "paragraph: and/or 1/2 http://a/b",
  ]);
});

test("undo takes back the block first, and then the words that found it", async ({ editor, page }) => {
  await editor.type("before");
  await page.waitForTimeout(600);
  await editor.type(" /todo");
  await page.keyboard.press("Enter");
  expect(await editor.blocks()).toEqual(["paragraph: first", "taskList: before "]);
  await page.keyboard.press("ControlOrMeta+z");
  expect(await editor.blocks()).toEqual(["paragraph: first", "paragraph: before "]);
  await page.keyboard.press("ControlOrMeta+z");
  expect(await editor.blocks()).toEqual(["paragraph: first", "paragraph: before"]);
});

test("a divider leaves a line to go on", async ({ editor, page }) => {
  await editor.type("/divider");
  await page.keyboard.press("Enter");
  await editor.type("after");
  expect(await editor.blocks()).toEqual(["paragraph: first", "horizontalRule: ", "paragraph: after"]);
});

test("asks for the address of a video in the page, and says what is wrong with it", async ({ editor, page }) => {
  await editor.type("/video");
  await page.keyboard.press("Enter");
  const field = page.getByRole("textbox", { name: "YouTube video" });
  await expect(field).toBeFocused();
  await page.keyboard.type("https://example.com/watch?v=dQw4w9WgXcQ");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("alert")).toHaveText("This is not the address of a YouTube video");
  await field.fill("youtu.be/dQw4w9WgXcQ?t=43");
  await page.keyboard.press("Enter");
  await expect(editor.surface).toBeFocused();
  expect(await editor.nodes("youtube")).toMatchObject([
    { attrs: { src: "https://youtu.be/dQw4w9WgXcQ?t=43", start: 43 } },
  ]);
  await expect(page.getByRole("button", { name: "Play" })).toBeVisible();
  await expect(page.locator("iframe")).toHaveCount(0);
});

test("Escape leaves a form without a trace", async ({ editor, page }) => {
  await editor.type("/tweet");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("textbox", { name: "Post on X" })).toBeFocused();
  await page.keyboard.press("Escape");
  await editor.type("text");
  expect(await editor.blocks()).toEqual(["paragraph: first", "paragraph: text"]);
});

test("an equation shows its result while it is written, and can be changed", async ({ editor, page }) => {
  await editor.type("area /equation");
  await page.keyboard.press("Enter");
  const field = page.getByRole("textbox", { name: "Equation in LaTeX" });
  await expect(field).toBeFocused();
  await page.keyboard.type("\\pi r^2");
  await expect(page.locator(".vats-equation .katex")).toBeVisible();
  await page.keyboard.press("Enter");
  await editor.type(" here");
  expect(await editor.nodes("math")).toMatchObject([{ attrs: { latex: "\\pi r^2" } }]);
  expect(await editor.blocks()).toEqual(["paragraph: first", "paragraph: area  here"]);

  await page.locator(".vats-math").click();
  await expect(field).toHaveValue("\\pi r^2");
  await field.fill("\\frac{1");
  await expect(page.getByRole("status").filter({ hasText: /./ }).first()).toBeVisible();
  await field.fill("x");
  await page.keyboard.press("Enter");
  expect(await editor.nodes("math")).toMatchObject([{ attrs: { latex: "x" } }]);
});

test("adds several images at once", async ({ editor, page }) => {
  // Playwright needs a moment before it catches the window for files.
  const chooser = page.waitForEvent("filechooser");
  await editor.type("/photo");
  await page.keyboard.press("Enter");
  const image = (name: string) => ({ name, mimeType: "image/png", buffer: Buffer.from(PNG_BASE64, "base64") });
  await (await chooser).setFiles([image("a.png"), image("b.png")]);
  await expect.poll(async () => (await editor.nodes("image")).length).toBe(2);
  await editor.surface.focus();
  await editor.type("after");
  expect(await editor.blocks()).toEqual(["paragraph: first", "image: ", "image: ", "paragraph: after"]);
});

test("the options have the names people look for", async ({ editor }) => {
  await editor.type("/list");
  expect((await options(editor)).map((text) => text.split("\n")[0])).toEqual([
    "To-do list",
    "Bulleted list",
    "Numbered list",
  ]);
});
