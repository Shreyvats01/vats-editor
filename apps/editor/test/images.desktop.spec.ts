import { PNG_DATA_URL } from "../../web/e2e/editor";
import { type Editor2, expect, test } from "./version-2";

const show = async (editor: Editor2, attrs = {}) => {
  await editor.setContent({
    type: "doc",
    content: [
      { type: "paragraph", content: [{ type: "text", text: "above" }] },
      { type: "image", attrs: { src: PNG_DATA_URL, width: 300, ...attrs } },
      { type: "paragraph", content: [{ type: "text", text: "below" }] },
    ],
  });
  await editor.surface.locator("img").click();
  await expect(editor.page.getByRole("toolbar", { name: "Image" })).toBeVisible();
};
const attrs = async (editor: Editor2) => (await editor.nodes("image"))[0]?.attrs;

test("aligns an image", async ({ editor }) => {
  await show(editor);
  await expect(editor.button("Align left")).toHaveAttribute("aria-pressed", "true");
  await editor.button("Center").click();
  await expect(editor.button("Center")).toHaveAttribute("aria-pressed", "true");
  expect(await attrs(editor)).toMatchObject({ align: "center" });
  const [image, text] = [
    await editor.surface.locator("img").boundingBox(),
    await editor.surface.locator("p").first().boundingBox(),
  ];
  if (!image || !text) throw new Error("not on the page");
  expect(Math.abs(image.x + image.width / 2 - (text.x + text.width / 2))).toBeLessThan(2);
});

test("a caption is written below the image, and undone in one go", async ({ editor, page }) => {
  await show(editor);
  await editor.button("Caption").click();
  await expect(page.getByRole("textbox", { name: "Caption" })).toBeFocused();
  await editor.type("Three hills");
  expect(await attrs(editor)).toMatchObject({ caption: "Three hills" });
  await page.keyboard.press("Enter");
  await expect(editor.surface).toBeFocused();
  await page.keyboard.press("ControlOrMeta+z");
  expect((await attrs(editor))?.caption ?? null).toBeNull();
  await page.keyboard.press("ControlOrMeta+Shift+z");
  expect(await attrs(editor)).toMatchObject({ caption: "Three hills" });
});

test("describes an image for people who cannot see it", async ({ editor, page }) => {
  await show(editor);
  await editor.button("Add alt text").click();
  const field = page.getByRole("textbox", { name: "What does this image show?" });
  await expect(field).toBeFocused();
  await editor.type("A chart");
  await page.keyboard.press("Enter");
  await expect(editor.surface.getByRole("img", { name: "A chart" })).toBeVisible();
  await expect(editor.button("Edit alt text")).toBeVisible();
});

test("the arrow keys resize it as well", async ({ editor, page }) => {
  await show(editor);
  await page.getByRole("slider", { name: "Image width" }).focus();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  expect(await attrs(editor)).toMatchObject({ width: 332 });
});

test("never grows wider than the page", async ({ editor, page }) => {
  await show(editor);
  const box = await editor.resizeHandle.boundingBox();
  if (!box) throw new Error("no handle");
  await page.mouse.move(box.x + 8, box.y + 5);
  await page.mouse.down();
  await page.mouse.move(box.x + 900, box.y + 5, { steps: 5 });
  await page.mouse.up();
  const text = await editor.surface.locator("p").first().boundingBox();
  expect((await attrs(editor))?.width).toBe(Math.round(text?.width ?? 0));
});

test("deletes the image, and undo brings it back", async ({ editor, page }) => {
  await show(editor);
  await editor.button("Delete").click();
  expect(await editor.blocks()).toEqual(["paragraph: above", "paragraph: below"]);
  await page.keyboard.press("ControlOrMeta+z");
  expect(await editor.blocks()).toEqual(["paragraph: above", "image: ", "paragraph: below"]);
});

test("a new picture takes over the caption, and the old one stays until then", async ({ editor, page }) => {
  let fail = true;
  const src = `${PNG_DATA_URL}#new`;
  await page.route("**/api/upload", (route) =>
    fail ? route.fulfill({ status: 500 }) : route.fulfill({ json: { url: src } }),
  );
  await show(editor, { caption: "Three hills", align: "center" });
  const chooser = page.waitForEvent("filechooser");
  await editor.button("Replace").click();
  const buffer = Buffer.from(PNG_DATA_URL.split(",")[1] ?? "", "base64");
  await (await chooser).setFiles({ name: "new.png", mimeType: "image/png", buffer });
  await expect(page.getByRole("alert")).toContainText("Could not upload new.png");
  expect(await attrs(editor)).toMatchObject({ src: PNG_DATA_URL, caption: "Three hills" });
  fail = false;
  await editor.button("Try again").click();
  await expect.poll(async () => (await attrs(editor))?.src).toBe(src);
  expect(await attrs(editor)).toMatchObject({ caption: "Three hills", align: "center", width: 300 });
  expect(await editor.blocks()).toEqual(["paragraph: above", "image: ", "paragraph: below"]);
  await page.keyboard.press("ControlOrMeta+z");
  expect(await attrs(editor)).toMatchObject({ src: PNG_DATA_URL, caption: "Three hills" });
});

test("says so when an image cannot be shown", async ({ editor }) => {
  await editor.setContent({
    type: "doc",
    content: [{ type: "image", attrs: { src: "/missing.png", alt: "A chart" } }],
  });
  await expect(editor.surface.getByText("This image cannot be shown: A chart")).toBeVisible();
});

test("a failed upload can be tried again", async ({ editor, page }) => {
  let calls = 0;
  await page.route("**/api/upload", (route) =>
    ++calls === 1 ? route.fulfill({ status: 500 }) : route.fulfill({ json: { url: PNG_DATA_URL } }),
  );
  await editor.setContent("<p>text</p>");
  await editor.paste({ files: [{ name: "a.png" }] });
  await expect(page.getByRole("alert")).toContainText("Could not upload a.png");
  await editor.button("Try again").click();
  await expect.poll(async () => (await editor.nodes("image")).length).toBe(1);
  expect(await editor.blocks()).toEqual(["paragraph: text", "image: "]);
});

test("an upload can be given up", async ({ editor, page }) => {
  await page.route("**/api/upload", (route) => route.fulfill({ status: 500 }));
  await editor.setContent("<p>text</p>");
  await editor.paste({ files: [{ name: "a.png" }] });
  await editor.button("Remove").click();
  await expect(page.locator(".vats-upload")).toHaveCount(0);
  expect(await editor.blocks()).toEqual(["paragraph: text"]);
  await expect(editor.surface).toBeFocused();
});

test("typing goes on while an image is on its way", async ({ editor, page }) => {
  let arrive = () => {};
  const arrived = new Promise<void>((resolve) => {
    arrive = resolve;
  });
  await page.route("**/api/upload", async (route) => {
    await arrived;
    await route.fulfill({ json: { url: PNG_DATA_URL } });
  });
  await editor.lines("above", "");
  await editor.paste({ files: [{ name: "a.png" }] });
  await expect(editor.uploadPlaceholder).toBeVisible();
  await editor.type("typed meanwhile");
  arrive();
  await expect.poll(async () => (await editor.nodes("image")).length).toBe(1);
  await editor.type(" and after");
  expect(await editor.blocks()).toEqual(["paragraph: above", "image: ", "paragraph: typed meanwhile and after"]);
});
