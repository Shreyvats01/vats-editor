import { expect, test } from "./editor";

test("arrow keys move the selection and Enter runs it", async ({ editor, page }) => {
  await editor.setContent("<p></p>");
  await editor.type("/heading");
  await expect(editor.selectedCommand).toHaveText("Heading 1");
  await page.keyboard.press("ArrowDown");
  await expect(editor.selectedCommand).toHaveText("Heading 2");
  await page.keyboard.press("ArrowDown");
  await expect(editor.selectedCommand).toHaveText("Heading 3");
  await page.keyboard.press("ArrowUp");
  await expect(editor.selectedCommand).toHaveText("Heading 2");
  await page.keyboard.press("Enter");
  await editor.type("Title");
  expect(await editor.blocks()).toEqual(["heading: Title"]);
  expect((await editor.nodes("heading"))[0]?.attrs?.level).toBe(2);
});

for (const [query, command] of [
  ["photo", "Image"],
  ["video", "Youtube"],
  ["task", "To-do List"],
  ["codeblock", "Code"],
] as const) {
  test(`finds "${command}" when searching for "${query}"`, async ({ editor }) => {
    await editor.setContent("<p></p>");
    await editor.type(`/${query}`);
    await expect(editor.selectedCommand).toHaveText(editor.title(command));
  });
}

test("pressing Enter on a bare slash stays in the editor", async ({ editor, page, context }) => {
  await editor.setContent("<p></p>");
  await editor.type("/");
  await expect(editor.slashMenu).toBeVisible();
  const opened = context.waitForEvent("page", { timeout: 1500 }).then(
    (popup) => popup.url(),
    () => "nothing",
  );
  await page.keyboard.press("Enter");
  expect(await opened).toBe("nothing");
});

test("Escape closes the menu and leaves the text alone", async ({ editor, page }) => {
  await editor.setContent("<p></p>");
  await editor.type("/head");
  await page.keyboard.press("Escape");
  await expect(editor.slashMenu).toHaveCount(0);
  await page.keyboard.press("Enter");
  await editor.type("next");
  expect(await editor.blocks()).toEqual(["paragraph: /head", "paragraph: next"]);
});

test("does nothing inside a code block", async ({ editor, page }) => {
  await editor.setContent({
    type: "doc",
    content: [{ type: "codeBlock", content: [{ type: "text", text: "a" }] }],
  });
  await editor.codeBlock.locator("code").click();
  await page.keyboard.press("End");
  await editor.type(" /x");
  await expect(editor.slashMenu).toHaveCount(0);
  await page.keyboard.press("Enter");
  await editor.type("b");
  expect(await editor.blocks()).toEqual(["codeBlock: a /x\nb"]);
});

test("a keydown handler that returns handleCommandNavigation keeps working", { tag: "@v1" }, async ({ editor, page }) => {
  // 1.0.0 told every app to install this handler, so upgrading must be enough to fix the menu.
  await editor.setContent("<p></p>");
  await editor.type("/list");
  const first = await editor.selectedCommand.innerText();
  await page.keyboard.press("ArrowDown");
  await expect(editor.selectedCommand).not.toHaveText(first);
});
