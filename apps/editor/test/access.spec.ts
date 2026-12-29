import AxeBuilder from "@axe-core/playwright";
import { type Editor2, expect, test } from "./version-2";

const audit = async (editor: Editor2, what: string) => {
  // Menus fade in. Colors only count once they are there.
  await editor.page.waitForTimeout(100);
  const { violations } = await new AxeBuilder({ page: editor.page }).analyze();
  const found = violations.map(
    ({ id, impact, nodes }) => `${impact} ${id}: ${nodes.map(({ html }) => html).join("\n")}`,
  );
  expect(found, what).toEqual([]);
};

for (const colorScheme of ["light", "dark"] as const) {
  test.describe(colorScheme, () => {
    test.use({ colorScheme });

    test("the page has no accessibility problems", async ({ editor }) => {
      await editor.surface.locator(".vats-math .katex").waitFor();
      await editor.surface.locator(".hljs-keyword").first().waitFor();
      await audit(editor, "writing");
      await editor.show("Preview");
      await audit(editor, "reading");
      await editor.show("Split Inspector");
      await expect(editor.page.getByRole("tabpanel")).toContainText("Five things");
      await audit(editor, "source");
    });

    test("every color can be read", async ({ editor }) => {
      const colors = ["gray", "brown", "orange", "yellow", "green", "blue", "purple", "pink", "red"];
      await editor.setContent({
        type: "doc",
        content: colors.map((color) => ({
          type: "paragraph",
          content: [
            { type: "text", text: `${color} text `, marks: [{ type: "textStyle", attrs: { color } }] },
            { type: "text", text: `${color} back`, marks: [{ type: "highlight", attrs: { color } }] },
          ],
        })) as never,
      });
      await audit(editor, "colors");
    });

    test("no menu has accessibility problems", async ({ editor, page }) => {
      await editor.lines("some words here", "");
      await editor.type("/");
      await expect(editor.slashMenu).toBeVisible();
      await audit(editor, "slash menu");
      await page.keyboard.press("Escape");
      await page.keyboard.press("Backspace");
      // On Android, ProseMirror ignores the selection for 50 ms after this key.
      await page.waitForTimeout(100);

      await editor.select("some words here", "words");
      await expect(editor.toolbar).toBeVisible();
      await audit(editor, "toolbar");
      await editor.button("Text color").click();
      await audit(editor, "colors");
      await page.keyboard.press("Escape");
      await page.keyboard.press("ControlOrMeta+k");
      await page.keyboard.type("nope");
      await page.keyboard.press("Enter");
      await audit(editor, "link form");
      await page.keyboard.press("Escape");

      await page.keyboard.press("ControlOrMeta+/");
      await expect(page.getByRole("menu", { name: "Block" })).toBeVisible();
      await audit(editor, "block menu");
      await page.keyboard.press("Enter");
      await audit(editor, "turn into");
      await page.keyboard.press("Escape");
      await page.keyboard.press("Escape");

      await page.keyboard.press("ControlOrMeta+f");
      await editor.button("Replace").first().click();
      await audit(editor, "find");
      await page.keyboard.press("Escape");
    });

    test("images and their forms have no accessibility problems", async ({ editor }) => {
      await editor.surface.locator(".vats-image img").click();
      await expect(editor.page.getByRole("toolbar", { name: "Image" })).toBeVisible();
      await audit(editor, "image bar");
      await editor.button("Edit alt text").click();
      await audit(editor, "alt text");
    });
  });
}
