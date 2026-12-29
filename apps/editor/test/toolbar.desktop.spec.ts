import { type Editor2, expect, test } from "./version-2";

/** The toolbar and the selected words must not share a pixel. */
const isClear = (editor: Editor2) =>
  editor.page.evaluate(() => {
    const bar = document.querySelector(".vats-toolbar")?.getBoundingClientRect();
    const words = getSelection()?.getRangeAt(0).getClientRects();
    if (!bar || !words?.length) return false;
    return Array.from(words).every(
      (word) => word.bottom <= bar.top || word.top >= bar.bottom || word.right <= bar.left || word.left >= bar.right,
    );
  });

test("shows for selected words, and hides without them", async ({ editor, page }) => {
  await editor.setContent("<p>some words here</p><p>more</p>");
  await expect(editor.toolbar).toHaveCount(0);
  await editor.select("some words here", "words");
  await expect(editor.toolbar).toBeVisible();
  expect(await isClear(editor)).toBe(true);
  await page.keyboard.press("ArrowRight");
  await expect(editor.toolbar).toHaveCount(0);
});

test("waits until the mouse is released", async ({ editor, page }) => {
  await editor.setContent("<p>some words here</p>");
  const box = await editor.surface.locator("p").first().boundingBox();
  if (!box) throw new Error("no text");
  await page.mouse.move(box.x + 2, box.y + 10);
  await page.mouse.down();
  await page.mouse.move(box.x + 90, box.y + 10, { steps: 5 });
  await page.waitForTimeout(100);
  await expect(editor.toolbar).toHaveCount(0);
  await page.mouse.up();
  await expect(editor.toolbar).toBeVisible();
});

test("never covers the selection, wherever it is", async ({ editor, page }) => {
  await editor.setContent(`<p>first line</p>${"<p>a line of the page</p>".repeat(60)}<p>last line</p>`);
  await editor.select("last line");
  await page.keyboard.press("Shift+ArrowLeft");
  await expect(editor.toolbar).toBeVisible();
  await expect.poll(() => isClear(editor)).toBe(true);
  // Scrolled so that the words are right below the edge of the window.
  await page.evaluate(() => {
    const top = getSelection()?.getRangeAt(0).getBoundingClientRect().top ?? 0;
    window.scrollBy(0, top - 10);
  });
  await expect.poll(() => isClear(editor)).toBe(true);
  await expect(editor.toolbar).toBeInViewport({ ratio: 1 });
});

test("a selection larger than the window keeps the toolbar in sight", async ({ editor, page }) => {
  await editor.setContent("<p>a line of the page</p>".repeat(80));
  await editor.caret("start");
  await page.keyboard.press("ControlOrMeta+a");
  await expect(editor.toolbar).toBeInViewport({ ratio: 1 });
});

test("the keyboard reaches every tool and comes back", async ({ editor, page }) => {
  await editor.setContent("<p>some words here</p>");
  await editor.select("some words here", "words");
  await expect(editor.toolbar).toBeVisible();
  await page.keyboard.press("Alt+F10");
  await expect(editor.toolbar.getByRole("button").first()).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(editor.button("Bold")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(editor.button("Bold")).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("Escape");
  await expect(editor.surface).toBeFocused();
  await editor.type("new");
  expect(await editor.blocks()).toEqual(["paragraph: some new here"]);
});

test("each button does what it says and shows it", async ({ editor, page }) => {
  await editor.setContent("<p>some words here</p>");
  await editor.select("some words here", "words");
  for (const [name, mark] of [
    ["Bold", "bold"],
    ["Italic", "italic"],
    ["Underline", "underline"],
    ["Strikethrough", "strike"],
    ["Code", "code"],
  ] as const) {
    await editor.button(name).click();
    await expect(editor.button(name)).toHaveAttribute("aria-pressed", "true");
    expect(JSON.stringify(await editor.json())).toContain(`"type":"${mark}"`);
    await editor.button(name).click();
    await expect(editor.button(name)).toHaveAttribute("aria-pressed", "false");
  }
  await expect(editor.surface).toBeFocused();
  await page.getByRole("button", { name: "Text", exact: true }).click();
  await editor.item("Quote").click();
  expect(await editor.blocks()).toEqual(["blockquote: some words here"]);
});

test("says when a selection holds several kinds of blocks", async ({ editor, page }) => {
  await editor.setContent("<h2>title</h2><p>text</p>");
  await editor.caret({ in: "title", at: 0 });
  await page.keyboard.press("Shift+ArrowDown");
  await page.keyboard.press("Shift+End");
  await expect(editor.button("Multiple")).toBeVisible();
});

test("colors words by name, and takes the color away again", async ({ editor, page }) => {
  await editor.setContent("<p>some words here</p>");
  await editor.select("some words here", "words");
  const pick = async (kind: string, color: string) => {
    await editor.button("Text color").click();
    await page.getByRole("radiogroup", { name: kind }).getByRole("radio", { name: color }).click();
  };
  await pick("Text", "Red");
  await pick("Background", "Yellow");
  const words = editor.surface.locator('[data-text-color="red"]');
  await expect(words).toHaveText("words");
  await expect(editor.surface.locator('mark[data-color="yellow"]')).toHaveText("words");
  await pick("Text", "Default");
  await expect(words).toHaveCount(0);
  await expect(editor.surface).toBeFocused();
});

test("selected words become an equation", async ({ editor }) => {
  await editor.setContent("<p>so x^2 grows</p>");
  await editor.select("so x^2 grows", "x^2");
  await editor.button("Equation").click();
  expect(await editor.nodes("math")).toMatchObject([{ attrs: { latex: "x^2" } }]);
});

test("a line that the selection only touches stays as it is", async ({ editor, page }) => {
  await editor.setContent("<p>one</p><ul><li>two</li></ul>");
  await editor.caret("start");
  await page.keyboard.press("Shift+ArrowDown");
  await editor.toolbar.getByRole("button", { name: "Text", exact: true }).click();
  await editor.item("Heading 2").click();
  expect(await editor.blocks()).toEqual(["heading: one", "bulletList: two"]);
});
