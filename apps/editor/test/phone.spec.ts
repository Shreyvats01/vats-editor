import { expect, test } from "./version-2";

const box = async (locator: import("@playwright/test").Locator) => {
  const found = await locator.boundingBox();
  if (!found) throw new Error("not on the page");
  return found;
};

test("the tools sit at the bottom while somebody writes", async ({ editor, page }) => {
  await editor.setContent("<p>some words</p>");
  await editor.surface.locator("p").first().tap();
  await expect(editor.toolbar).toBeVisible();
  const { height } = page.viewportSize() ?? { height: 0 };
  const dock = await box(editor.toolbar);
  expect(Math.abs(dock.y + dock.height - height)).toBeLessThan(2);
});

test("every tool fits on the narrowest phones, and is large enough for a thumb", async ({ editor, page }) => {
  await page.setViewportSize({ width: 360, height: 700 });
  await editor.setContent("<p>some words</p>");
  const check = async (names: string[]) => {
    for (const name of names) {
      await expect(editor.button(name), name).toBeInViewport({ ratio: 1 });
      const { width, height } = await box(editor.button(name));
      expect(Math.min(width, height), name).toBeGreaterThanOrEqual(40);
    }
    await expect(editor.toolbar.getByRole("button")).toHaveCount(names.length);
  };
  await check(["Insert a block", "This block", "Text", "Bold", "Italic", "Link", "Undo", "Redo"]);
  await editor.select("some words", "words");
  await check(["Text", "Bold", "Italic", "Underline", "Strikethrough", "Code", "Link", "Text color"]);
});

test("the tools leave with the keyboard", async ({ editor, page }) => {
  await editor.setContent("<p>some words</p>");
  await expect(editor.toolbar).toBeVisible();
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await expect(editor.toolbar).toHaveCount(0);
});

test("a tap on a tool keeps the keyboard open", async ({ editor }) => {
  await editor.setContent("<p>some words</p>");
  await editor.button("Bold").tap();
  await expect(editor.surface).toBeFocused();
  await editor.type("x");
  expect(JSON.stringify(await editor.json())).toContain('"marks":[{"type":"bold"}],"text":"x"');
  await editor.button("Undo").tap();
  expect(await editor.blocks()).toEqual(["paragraph: some words"]);
  await expect(editor.surface).toBeFocused();
});

test("plus opens the blocks, and a tap inserts one", async ({ editor }) => {
  await editor.lines("first", "");
  await editor.button("Insert a block").tap();
  await expect(editor.slashMenu).toBeVisible();
  const option = editor.slashMenu.getByRole("option", { name: "To-do list" });
  expect((await box(option)).height).toBeGreaterThanOrEqual(44);
  await option.tap();
  await editor.type("milk");
  expect(await editor.blocks()).toEqual(["paragraph: first", "taskList: milk"]);
  await expect(editor.surface).toBeFocused();
});

test("the block menu opens from the tools and stays on the screen", async ({ editor, page }) => {
  await editor.setContent("<p>one</p><p>two</p>");
  await editor.button("This block").tap();
  const menu = page.getByRole("menu", { name: "Block" });
  await expect(menu).toBeInViewport({ ratio: 1 });
  await expect(editor.surface).toBeFocused();
  await editor.item("Duplicate").tap();
  expect(await editor.blocks()).toEqual(["paragraph: one", "paragraph: two", "paragraph: two"]);
});

test("a tap on a selected block puts the cursor in it", async ({ editor, page }) => {
  await editor.setContent("<p>one</p><p>two</p>");
  const first = editor.surface.locator("p").first();
  await first.tap();
  await editor.button("This block").tap();
  await page.keyboard.press("Escape");
  await expect(page.locator(".vats-selected")).toHaveCount(1);
  await first.tap();
  await expect(page.locator(".vats-selected")).toHaveCount(0);
  await expect(editor.button("Insert a block")).toBeVisible();
  await page.keyboard.type("!");
  expect((await editor.blocks()).join()).toMatch(/^paragraph: (one!|on!e|o!ne|!one),paragraph: two$/);
});

test("turns a block into another one", async ({ editor, page }) => {
  await editor.setContent("<p>words</p>");
  await editor.toolbar.getByRole("button", { name: "Text", exact: true }).tap();
  await page.getByRole("menuitemradio", { name: "Heading 1" }).tap();
  expect(await editor.blocks()).toEqual(["heading: words"]);
  await expect(editor.toolbar.getByRole("button", { name: "Heading 1" })).toBeVisible();
});

test("nothing makes the page wider than the screen", async ({ editor, page }) => {
  const overflow = () => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(await overflow()).toBeLessThanOrEqual(0);
  await editor.setContent({
    type: "doc",
    content: [
      { type: "paragraph", content: [{ type: "text", text: "a".repeat(300) }] },
      { type: "codeBlock", content: [{ type: "text", text: "b".repeat(300) }] },
      { type: "youtube", attrs: { src: `https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=${"c".repeat(200)}` } },
    ],
  });
  expect(await overflow()).toBeLessThanOrEqual(0);
  await editor.show("Split Inspector");
  await expect(page.getByRole("tabpanel")).toBeInViewport();
  expect(await overflow()).toBeLessThanOrEqual(0);
});

test("fields are large enough that an iPhone does not zoom in", async ({ editor, page }) => {
  await editor.setContent("<p>word</p>");
  await editor.button("Link").tap();
  const field = page.getByRole("textbox", { name: "Address" });
  await expect(field).toBeFocused();
  expect(
    await field.evaluate((element) => Number.parseFloat(getComputedStyle(element).fontSize)),
  ).toBeGreaterThanOrEqual(16);
});
