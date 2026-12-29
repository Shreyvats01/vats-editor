import { PNG_DATA_URL, expect, test } from "./editor";

test("the block type label follows the selection", async ({ editor, page }) => {
  await editor.setContent("<h2>Heading here</h2><p>para text</p>");
  const label = page.getByRole("button", { name: /^(Text|Heading \d|Multiple)$/ });
  await editor.surface.locator("h2").dblclick({ position: { x: 20, y: 10 } });
  await expect(label).toHaveText("Heading 2");
  await editor.surface.locator("p").first().dblclick({ position: { x: 10, y: 10 } });
  await expect(label).toHaveText("Text");
});

test("bold shows as pressed only while the selection is bold", async ({ editor, page }) => {
  await editor.setContent("<p>plain <strong>strong</strong></p>");
  const bold = page.getByRole("button", { name: "Bold" });
  await editor.surface.locator("strong").dblclick();
  await expect(bold).toHaveAttribute("aria-pressed", "true");
  await editor.surface.locator("p").first().dblclick({ position: { x: 10, y: 10 } });
  await expect(bold).toHaveAttribute("aria-pressed", "false");
});

test("every toolbar button has a name", async ({ editor, page }) => {
  await editor.setContent("<p>hello world</p>");
  await editor.surface.locator("p").first().dblclick({ position: { x: 10, y: 10 } });
  await expect(page.getByRole("button", { name: "Bold" })).toBeVisible();
  const unnamed = await page
    .getByRole("button")
    .evaluateAll((buttons) =>
      buttons.filter((b) => !(b.textContent?.trim() || b.getAttribute("aria-label") || b.getAttribute("title"))).length,
    );
  expect(unnamed).toBe(0);
});

test("every tool fits on a phone screen", async ({ editor, page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await editor.setContent("<p>hello world</p>");
  await editor.surface.locator("p").first().dblclick({ position: { x: 10, y: 10 } });
  for (const name of ["Bold", "Code", "Text color"]) {
    await expect(page.getByRole("button", { name, exact: true })).toBeInViewport({ ratio: 1 });
  }
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});

test("clicking an image shows resize handles, and resizing keeps its alt text", async ({ editor, page }) => {
  await editor.setContent({
    type: "doc",
    content: [
      { type: "paragraph", content: [{ type: "text", text: "x" }] },
      { type: "image", attrs: { src: PNG_DATA_URL, alt: "A chart", title: "Q3", width: 300 } },
      { type: "paragraph" },
    ],
  });
  await editor.surface.locator("img").click();
  await expect(editor.resizeHandle).toBeVisible();
  const box = await editor.resizeHandle.boundingBox();
  if (!box) throw new Error("resize handle has no box");
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + 100, box.y, { steps: 6 });
  await page.mouse.up();
  await expect.poll(async () => Number((await editor.nodes("image"))[0]?.attrs?.width)).toBeGreaterThan(300);
  expect((await editor.nodes("image"))[0]?.attrs).toMatchObject({ alt: "A chart", title: "Q3" });
});

test("the drag handle sits in the margin beside the text", async ({ editor }) => {
  await editor.setContent("<p>some text here</p><p>more</p>");
  const paragraph = editor.surface.locator("p").first();
  await paragraph.hover();
  const [handle, text] = [await editor.dragHandle.boundingBox(), await paragraph.boundingBox()];
  if (!handle || !text) throw new Error("drag handle or text has no box");
  expect(handle.x + handle.width).toBeLessThanOrEqual(text.x + 1);
  expect(text.x - handle.x).toBeLessThan(40);
});

test("starts without editor warnings", async ({ page, editor }) => {
  const warnings: string[] = [];
  page.on("console", (message) => {
    if (message.text().includes("tiptap")) warnings.push(message.text());
  });
  await editor.open();
  expect(warnings).toEqual([]);
});
