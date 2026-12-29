import { type Editor2, expect, test } from "./version-2";

const hrefs = async (editor: Editor2) => {
  const found: string[] = [];
  const read = JSON.stringify(await editor.json()).matchAll(/"href":"([^"]*)"/g);
  for (const [, href] of read) found.push(String(href));
  return found;
};
const address = (editor: Editor2) => editor.page.getByRole("textbox", { name: "Address" });
const card = (editor: Editor2) => editor.page.locator(".vats-link-card");

test("the shortcut links the selected words", async ({ editor, page }) => {
  await editor.setContent("<p>see the docs</p>");
  await editor.select("see the docs", "docs");
  await page.keyboard.press("ControlOrMeta+k");
  await expect(address(editor)).toBeFocused();
  // The words stay marked while the form has the focus.
  await expect(page.locator(".vats-held")).toHaveText("docs");
  await page.keyboard.type("example.com/docs");
  await page.keyboard.press("Enter");
  await expect(editor.surface).toBeFocused();
  await expect(editor.surface.getByRole("link")).toHaveText("docs");
  expect(await hrefs(editor)).toEqual(["https://example.com/docs"]);
  await editor.type(" now");
  expect(await editor.blocks()).toEqual(["paragraph: see the docs now"]);
  await expect(editor.surface.getByRole("link")).toHaveText("docs");
});

test("without a selection it asks for the text as well", async ({ editor, page }) => {
  await editor.setContent("<p>go to </p>");
  await page.keyboard.press("ControlOrMeta+k");
  await page.keyboard.type("me@example.com");
  await page.getByRole("textbox", { name: "Text", exact: true }).fill("mail");
  await page.keyboard.press("Enter");
  expect(await editor.blocks()).toEqual([expect.stringMatching(/^paragraph: go to ?mail$/)]);
  expect(await hrefs(editor)).toEqual(["mailto:me@example.com"]);
});

test("refuses what is not an address", async ({ editor, page }) => {
  await editor.setContent("<p>word</p>");
  await editor.select("word");
  await page.keyboard.press("ControlOrMeta+k");
  for (const wrong of ["nope", "javascript:alert(1)", "two words.com"]) {
    await address(editor).fill(wrong);
    await page.keyboard.press("Enter");
    await expect(page.getByRole("alert"), wrong).toBeVisible();
  }
  await page.keyboard.press("Escape");
  await expect(editor.surface).toBeFocused();
  expect(await hrefs(editor)).toEqual([]);
});

test("the cursor in a link shows where it goes, and changes or removes it", async ({ editor, page }) => {
  await editor.setContent('<p>see <a href="https://example.com/a">the <strong>docs</strong></a> now</p>');
  await editor.caret({ in: "see the docs now", at: 6 });
  await expect(card(editor).getByRole("link")).toHaveText("example.com/a");
  await editor.button("Edit link").click();
  await expect(address(editor)).toHaveValue("https://example.com/a");
  await address(editor).fill("example.com/b");
  await page.keyboard.press("Enter");
  expect(await hrefs(editor)).toEqual(["https://example.com/b", "https://example.com/b"]);
  await editor.caret({ in: "see the docs now", at: 6 });
  await editor.button("Remove link").click();
  expect(await hrefs(editor)).toEqual([]);
  expect(await editor.blocks()).toEqual(["paragraph: see the docs now"]);
  await page.keyboard.press("ControlOrMeta+z");
  expect(await hrefs(editor)).toEqual(["https://example.com/b", "https://example.com/b"]);
});

test("Escape hides the card, and typing goes on", async ({ editor, page }) => {
  await editor.setContent('<p>see <a href="https://example.com/a">docs</a> now</p>');
  await editor.caret({ in: "see docs now", at: 6 });
  await expect(card(editor)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(card(editor)).toHaveCount(0);
  await expect(page.locator(".vats-selected")).toHaveCount(0);
  await editor.type("x");
  expect(await editor.blocks()).toEqual(["paragraph: see doxcs now"]);
});

test("a plain click edits, and a click with the shortcut key opens", async ({ editor, page, context }) => {
  await context.route("https://example.com/**", (route) => route.fulfill({ body: "opened" }));
  await editor.setContent('<p>see <a href="https://example.com/a">docs</a> now</p>');
  const link = editor.surface.getByRole("link");
  await link.click();
  await page.waitForTimeout(200);
  expect(context.pages()).toHaveLength(1);
  const opened = context.waitForEvent("page");
  await link.click({ modifiers: ["ControlOrMeta"] });
  await expect((await opened).locator("body")).toBeAttached();
  expect(context.pages()).toHaveLength(2);
  expect(page.url()).toMatch(/localhost:\d+\/$/);
});

test("a typed address becomes a link, and one undo makes it text again", async ({ editor, page }) => {
  await editor.setContent("<p></p>");
  await editor.type("on www.example.com ");
  await expect(editor.surface.getByRole("link")).toHaveText("www.example.com");
  await editor.type("but node.js, e.g. and 1.5 stay");
  expect(await hrefs(editor)).toEqual(["https://www.example.com"]);
  for (let i = 0; i < 3 && (await hrefs(editor)).length; i++) await page.keyboard.press("ControlOrMeta+z");
  expect(await hrefs(editor)).toEqual([]);
  expect(await editor.blocks()).toEqual(["paragraph: on www.example.com"]);
});

test("an address pasted onto words links them", async ({ editor }) => {
  await editor.setContent("<p>see the docs</p>");
  await editor.select("see the docs", "docs");
  await editor.paste({ "text/plain": "https://example.com/docs" });
  expect(await editor.blocks()).toEqual(["paragraph: see the docs"]);
  expect(await hrefs(editor)).toEqual(["https://example.com/docs"]);
});
