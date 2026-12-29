import { expect, test } from "./editor";

test("restores the document after a reload", async ({ editor, page }) => {
  await editor.setContent("<p>My saved work</p>");
  await expect(editor.savedNote).toBeVisible();
  await page.waitForTimeout(600);
  await page.reload();
  await editor.ready();
  expect(await editor.blocks()).toEqual(["paragraph: My saved work"]);
});

test("keeps the last keystrokes when the page is closed straight away", async ({ editor, page }) => {
  await editor.setContent("<p></p>");
  await editor.type("typed just now");
  await page.reload();
  await editor.ready();
  expect(await editor.blocks()).toEqual(["paragraph: typed just now"]);
});

test("keeps edits when switching between views", async ({ editor, page }) => {
  await editor.setContent("<p>My saved work</p>");
  for (const view of ["Split Inspector", "Preview", "Split Inspector", "Editor"] as const) {
    await editor.show(view);
    await page.waitForTimeout(100);
    expect(await editor.blocks(), `after switching to ${view}`).toEqual(["paragraph: My saved work"]);
  }
});

test("preview cannot be edited, and the editor can again afterwards", async ({ editor }) => {
  await editor.setContent("<p>My saved work</p>");
  await editor.show("Preview");
  await expect(editor.surface).toHaveAttribute("contenteditable", "false");
  await expect(editor.previewNote).toBeVisible();
  await editor.show("Editor");
  await expect(editor.surface).toHaveAttribute("contenteditable", "true");
});

test("counts words for a restored document before any edit", async ({ editor, page }) => {
  await editor.setContent("<p>one two three</p>");
  await page.waitForTimeout(600);
  await page.reload();
  await editor.ready();
  await expect(page.getByText(/^3\s*words$/)).toBeVisible();
});

test("reset brings back the sample and does not resurrect old text", async ({ editor, page }) => {
  await editor.setContent("<p>My saved work</p>");
  await editor.reset();
  await page.waitForTimeout(700);
  await page.reload();
  await editor.ready();
  expect((await editor.blocks())[0]).toContain(editor.sample);
});

test("says so when the browser refuses to save", async ({ editor, page }) => {
  await page.evaluate(() => {
    Storage.prototype.setItem = () => {
      throw new DOMException("full", "QuotaExceededError");
    };
  });
  await editor.setContent("<p>too big to store</p>");
  await expect(page.getByText("Not saved")).toBeVisible();
  await expect(editor.savingNote).toHaveCount(0);
});

test("exports HTML without a document wrapper", async ({ editor, page }) => {
  await editor.setContent("<p>hi</p>");
  await page.waitForTimeout(600);
  // Not every browser lets a test read the clipboard, so this looks at what the page puts there.
  const written = page.evaluate(
    () =>
      new Promise<string>((resolve) => {
        navigator.clipboard.writeText = async (text) => resolve(text);
      }),
  );
  await editor.copyHtml();
  expect(await written).toMatch(/^<p>hi<\/p>/);
});
