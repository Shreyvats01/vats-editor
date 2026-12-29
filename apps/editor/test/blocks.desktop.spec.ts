import { type Editor2, expect, test } from "./version-2";

const three = "<p>one</p><p>two</p><p>three</p>";

const openMenu = async (editor: Editor2, text: string) => {
  await editor.surface.getByText(text, { exact: true }).hover();
  await editor.dragHandle.click();
  await expect(editor.page.getByRole("menu", { name: "Block" })).toBeVisible();
};

/** Drags the block that reads `text` to a place next to the block that reads `to`. */
const drag = async (editor: Editor2, text: string, to: string, side: "above" | "below", drop = true) => {
  const { page } = editor;
  await editor.surface.getByText(text, { exact: true }).hover();
  const from = await editor.dragHandle.boundingBox();
  const target = await editor.surface.getByText(to, { exact: true }).boundingBox();
  if (!from || !target) throw new Error("Nothing to drag");
  await page.mouse.move(from.x + 10, from.y + 10);
  await page.mouse.down();
  await page.mouse.move(target.x + 60, target.y + (side === "above" ? 4 : target.height - 4), { steps: 8 });
  await expect(page.locator(".vats-drop-line")).toBeVisible();
  if (drop) await page.mouse.up();
};

test("plus adds a line below and opens the menu", async ({ editor, page }) => {
  await editor.setContent(three);
  await editor.surface.getByText("one").hover();
  await editor.button("Insert a block below").click();
  await expect(editor.slashMenu).toBeVisible();
  await page.keyboard.press("Escape");
  await editor.type("new");
  expect(await editor.blocks()).toEqual(["paragraph: one", "paragraph: new", "paragraph: two", "paragraph: three"]);
});

test("plus on an empty line uses that line", async ({ editor, page }) => {
  await editor.lines("one", "", "two");
  await editor.surface.locator("p").nth(1).hover();
  await editor.button("Insert a block below").click();
  await editor.type("quote");
  await page.keyboard.press("Enter");
  await editor.type("said");
  expect(await editor.blocks()).toEqual(["paragraph: one", "blockquote: said", "paragraph: two"]);
});

test("dragging moves a block, and undo brings it back", async ({ editor, page }) => {
  await editor.setContent(three);
  await drag(editor, "one", "three", "below");
  expect(await editor.blocks()).toEqual(["paragraph: two", "paragraph: three", "paragraph: one"]);
  await expect(page.locator(".vats-ghost, .vats-drop-line")).toHaveCount(0);
  await page.keyboard.press("ControlOrMeta+z");
  expect(await editor.blocks()).toEqual(["paragraph: one", "paragraph: two", "paragraph: three"]);
  await drag(editor, "three", "one", "above");
  expect(await editor.blocks()).toEqual(["paragraph: three", "paragraph: one", "paragraph: two"]);
});

test("Escape gives up a drag", async ({ editor, page }) => {
  await editor.setContent(three);
  await drag(editor, "one", "three", "below", false);
  await page.keyboard.press("Escape");
  await expect(page.locator(".vats-ghost, .vats-drop-line")).toHaveCount(0);
  await page.mouse.up();
  expect(await editor.blocks()).toEqual(["paragraph: one", "paragraph: two", "paragraph: three"]);
});

test("items of a list can be dragged one by one, also out of the list", async ({ editor }) => {
  await editor.setContent("<ul><li>a</li><li>b</li><li>c</li></ul><p>below</p>");
  await drag(editor, "a", "c", "below");
  expect(await editor.blocks()).toEqual(["bulletList: bca", "paragraph: below"]);
  await drag(editor, "c", "below", "below");
  expect(await editor.blocks()).toEqual(["bulletList: ba", "paragraph: below", "bulletList: c"]);
});

test("several selected blocks move together", async ({ editor, page }) => {
  await editor.setContent("<p>one</p><p>two</p><p>three</p><p>four</p>");
  await editor.caret({ in: "one" });
  await page.keyboard.press("Escape");
  await page.keyboard.press("Shift+ArrowDown");
  await expect(page.locator(".vats-selected")).toHaveCount(2);
  await drag(editor, "two", "four", "below");
  expect(await editor.blocks()).toEqual(["paragraph: three", "paragraph: four", "paragraph: one", "paragraph: two"]);
});

test("the menu duplicates, moves and deletes", async ({ editor }) => {
  await editor.setContent(three);
  await openMenu(editor, "two");
  await editor.item("Move up").click();
  expect(await editor.blocks()).toEqual(["paragraph: two", "paragraph: one", "paragraph: three"]);
  await openMenu(editor, "three");
  await editor.item("Duplicate").click();
  expect(await editor.blocks()).toEqual(["paragraph: two", "paragraph: one", "paragraph: three", "paragraph: three"]);
  await openMenu(editor, "one");
  await editor.item("Delete").click();
  expect(await editor.blocks()).toEqual(["paragraph: two", "paragraph: three", "paragraph: three"]);
});

test("the menu turns a block into another one, and knows what it is now", async ({ editor, page }) => {
  await editor.setContent(three);
  await openMenu(editor, "two");
  await editor.item("Turn into").click();
  await expect(page.getByRole("menuitemradio", { name: "Text" })).toHaveAttribute("aria-checked", "true");
  await page.getByRole("menuitemradio", { name: "Heading 2" }).click();
  expect(await editor.blocks()).toEqual(["paragraph: one", "heading: two", "paragraph: three"]);
  await openMenu(editor, "two");
  await editor.item("Turn into").click();
  await expect(page.getByRole("menuitemradio", { name: "Heading 2" })).toHaveAttribute("aria-checked", "true");
});

test("the menu works with the keyboard alone", async ({ editor, page }) => {
  await editor.setContent(three);
  await editor.caret({ in: "two" });
  await page.keyboard.press("ControlOrMeta+/");
  await expect(page.getByRole("menuitem", { name: "Turn into" })).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("menuitemradio", { name: "Text" })).toBeFocused();
  await page.keyboard.press("ArrowLeft");
  await expect(page.getByRole("menuitem", { name: "Turn into" })).toBeFocused();
  await page.keyboard.press("d");
  await expect(page.getByRole("menuitem", { name: "Duplicate" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(editor.surface).toBeFocused();
  expect(await editor.blocks()).toEqual(["paragraph: one", "paragraph: two", "paragraph: two", "paragraph: three"]);
});

test("a whole block gets a color, saved by its name", async ({ editor, page }) => {
  await editor.setContent("<p>one <strong>two</strong></p>");
  await openMenu(editor, "one two");
  await editor.item("Color").click();
  await page.getByRole("radiogroup", { name: "Background" }).getByRole("radio", { name: "Blue" }).click();
  await expect(editor.surface.locator('mark[data-color="blue"]').first()).toBeVisible();
  const [block] = (await editor.json()).content ?? [];
  expect(block?.content?.every((node) => JSON.stringify(node).includes('"color":"blue"'))).toBe(true);
});

test("a copied link leads back to its block", async ({ editor, page, browserName }) => {
  test.skip(browserName !== "chromium", "only Chromium lets a test read the clipboard");
  await editor.setContent(`${three}${"<p>filler</p>".repeat(150)}<p>the last one</p>`);
  await openMenu(editor, "one");
  await page.keyboard.press("Escape");
  await openMenu(editor, "the last one");
  await editor.item("Copy link").click();
  await expect(page.getByText("Link copied")).toBeVisible();
  await expect(editor.savedNote).toBeVisible();
  const link = await page.evaluate(() => navigator.clipboard.readText());
  await page.goto("about:blank");
  await page.goto(link);
  await editor.ready();
  await expect(editor.surface.getByText("the last one")).toBeInViewport();
});

test("Escape and a click elsewhere close the menu", async ({ editor, page }) => {
  await editor.setContent(three);
  const menu = page.getByRole("menu", { name: "Block" });
  await openMenu(editor, "one");
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  await expect(editor.surface).toBeFocused();
  await openMenu(editor, "one");
  await editor.pageTitle.click();
  await expect(menu).toHaveCount(0);
  await expect(editor.pageTitle).toBeFocused();
});

test("the controls stay beside the first line of every kind of block", async ({ editor }) => {
  await editor.setContent(
    "<h1>big</h1><ul><li>item<ul><li>inner</li></ul></li></ul><blockquote><p>said</p></blockquote><pre><code>code</code></pre>",
  );
  for (const text of ["big", "item", "inner", "said"]) {
    const line = editor.surface.getByText(text, { exact: true });
    await line.hover();
    const [grip, box] = [await editor.dragHandle.boundingBox(), await line.boundingBox()];
    if (!grip || !box) throw new Error(`No handle for ${text}`);
    expect(Math.abs(grip.y + grip.height / 2 - (box.y + box.height / 2)), text).toBeLessThan(4);
    expect(grip.x + grip.width, text).toBeLessThanOrEqual(box.x + 1);
  }
});
