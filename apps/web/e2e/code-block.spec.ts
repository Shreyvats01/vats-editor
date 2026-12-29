import { type EditorPage, expect, test } from "./editor";

const codeBlock = (language: string, text: string) => ({
  type: "doc",
  content: [{ type: "codeBlock", attrs: { language }, content: [{ type: "text", text }] }],
});

const format = async (editor: EditorPage, language: string, code: string) => {
  await editor.setContent(codeBlock(language, code));
  await editor.page.locator(".vats-code-block").hover();
  await editor.page.getByRole("button", { name: "Format code" }).click();
  await editor.page.waitForTimeout(200);
};

test("formats JSON without changing any value", async ({ editor }) => {
  await format(editor, "json", '{"id":12345678901234567890,"price":1.0,"tags":["a, b","{x}"],"none":[],"html":"<b>hi</b>"}');
  expect(await editor.blocks()).toEqual([
    `codeBlock: {
  "id": 12345678901234567890,
  "price": 1.0,
  "tags": [
    "a, b",
    "{x}"
  ],
  "none": [],
  "html": "<b>hi</b>"
}`,
  ]);
});

test("leaves invalid JSON alone", async ({ editor }) => {
  await format(editor, "json", '{"a": }');
  expect(await editor.blocks()).toEqual(['codeBlock: {"a": }']);
});

test("undo restores the code after formatting", async ({ editor, page }) => {
  await format(editor, "json", '{"a":1}');
  await editor.surface.focus();
  await page.keyboard.press("ControlOrMeta+z");
  expect(await editor.blocks()).toEqual(['codeBlock: {"a":1}']);
});

for (const language of ["html", "css", "sql", "javascript"]) {
  test(`offers no built-in formatter for ${language}`, async ({ editor, page }) => {
    await editor.setContent(codeBlock(language, "<div>code</div>"));
    await page.locator(".vats-code-block").hover();
    await expect(page.getByRole("button", { name: "Copy code" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Format code" })).toHaveCount(0);
  });
}
