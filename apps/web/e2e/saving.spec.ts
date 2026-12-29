import { expect, test } from "./editor";

test("restores the document after a reload", async ({ editor, page }) => {
  await editor.setContent("<p>My saved work</p>");
  await expect(page.getByText("Saved locally")).toBeVisible();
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
  for (const view of ["Split Inspector", "Preview", "Split Inspector", "Editor"]) {
    await page.getByRole("tab", { name: view }).click();
    await page.waitForTimeout(100);
    expect(await editor.blocks(), `after switching to ${view}`).toEqual(["paragraph: My saved work"]);
  }
});

test("preview cannot be edited, and the editor can again afterwards", async ({ editor, page }) => {
  await editor.setContent("<p>My saved work</p>");
  await page.getByRole("tab", { name: "Preview" }).click();
  await expect(editor.surface).toHaveAttribute("contenteditable", "false");
  await expect(page.getByText("Preview mode")).toBeVisible();
  await page.getByRole("tab", { name: "Editor" }).click();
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
  await page.getByRole("button", { name: "Reset" }).click();
  await page.waitForTimeout(700);
  await page.reload();
  await editor.ready();
  expect((await editor.blocks())[0]).toContain("Vats Editor");
});

test("says so when the browser refuses to save", async ({ editor, page }) => {
  await page.evaluate(() => {
    Storage.prototype.setItem = () => {
      throw new DOMException("full", "QuotaExceededError");
    };
  });
  await editor.setContent("<p>too big to store</p>");
  await expect(page.getByText("Not saved")).toBeVisible();
  await expect(page.getByText("Saving...")).toHaveCount(0);
});

test("exports HTML without a document wrapper", async ({ editor, page }) => {
  await editor.setContent("<p>hi</p>");
  await page.waitForTimeout(600);
  await page.getByRole("button", { name: "Export" }).click();
  await page.getByRole("menuitem", { name: "Copy HTML" }).click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toMatch(/^<p>hi<\/p>/);
});
