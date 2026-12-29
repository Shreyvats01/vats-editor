import { PNG_BASE64, expect, test } from "./editor";

const image = { name: "a.png" };

test("inserts every pasted image, in order", async ({ editor, page }) => {
  // The first upload finishes last, which must not change the order.
  let calls = 0;
  await page.route("**/api/upload", async (route) => {
    const call = ++calls;
    await new Promise((resolve) => setTimeout(resolve, call === 1 ? 400 : 20));
    await route.fulfill({ json: { url: `/opengraph-image.png?${route.request().headers()["x-vercel-filename"]}` } });
  });
  await editor.setContent("<p>before</p>");
  await editor.paste({ files: [{ name: "one.png" }, { name: "two.png" }, { name: "three.png" }] });
  await expect.poll(async () => (await editor.nodes("image")).length).toBe(3);
  expect((await editor.nodes("image")).map((node) => String(node.attrs?.src).split("?")[1])).toEqual([
    "one.png",
    "two.png",
    "three.png",
  ]);
  await expect(editor.uploadPlaceholder).toHaveCount(0);
});

test("does not cut a word in the wrong place", async ({ editor, page }) => {
  await editor.setContent("<p>hello</p>");
  for (let i = 0; i < 3; i++) await page.keyboard.press("ArrowLeft");
  await editor.paste({ files: [image] });
  await expect.poll(async () => (await editor.nodes("image")).length).toBe(1);
  expect(await editor.blocks()).toEqual(["paragraph: he", "image: ", "paragraph: llo"]);
});

test("a failed upload removes the spinner and keeps the text", async ({ editor, page }) => {
  await page.route("**/api/upload", (route) => route.fulfill({ status: 500 }));
  // Large files take a while to read, so the upload can fail before the preview is ready.
  await page.evaluate(() => {
    const read = FileReader.prototype.readAsDataURL;
    FileReader.prototype.readAsDataURL = function (blob) {
      setTimeout(() => read.call(this, blob), 300);
    };
  });
  await editor.setContent("<p>text</p>");
  await editor.paste({ files: [image] });
  await expect(page.getByText("Error uploading image")).toBeVisible();
  await page.waitForTimeout(500);
  await expect(editor.uploadPlaceholder).toHaveCount(0);
  expect(await editor.blocks()).toEqual(["paragraph: text"]);
});

test("keeps the image locally when the site has no upload server", async ({ editor, page }) => {
  await page.route("**/api/upload", (route) => route.fulfill({ status: 404 }));
  await editor.setContent("<p>text</p>");
  await editor.paste({ files: [image] });
  await expect.poll(async () => (await editor.nodes("image")).length).toBe(1);
  expect((await editor.nodes("image"))[0]?.attrs?.src).toMatch(/^data:image\/png/);
});

test("uploads files with names outside the Latin alphabet", async ({ editor, page }) => {
  const names: string[] = [];
  await page.route("**/api/upload", (route) => {
    names.push(decodeURIComponent(route.request().headers()["x-vercel-filename"] ?? ""));
    return route.fulfill({ json: { url: "/opengraph-image.png" } });
  });
  await editor.setContent("<p>text</p>");
  await editor.paste({ files: [{ name: "写真.png" }] });
  await expect.poll(async () => (await editor.nodes("image")).length).toBe(1);
  expect(names).toEqual(["写真.png"]);
});

test.describe("upload endpoint", () => {
  const png = Buffer.from(PNG_BASE64, "base64");
  const send = (type: string, data: Buffer, headers: Record<string, string> = {}) => ({
    data,
    headers: { "content-type": type, "x-vercel-filename": "a.png", "sec-fetch-site": "same-origin", ...headers },
  });

  test("rejects files that are not images", async ({ request }) => {
    const html = Buffer.from("<script>alert(1)</script>");
    expect((await request.post("/api/upload", send("text/html", html))).status()).toBe(415);
    expect((await request.post("/api/upload", send("image/svg+xml", html))).status()).toBe(415);
  });

  test("rejects content that does not match its type", async ({ request }) => {
    expect((await request.post("/api/upload", send("image/png", Buffer.from("<script>")))).status()).toBe(415);
  });

  test("rejects files over the size limit", async ({ request }) => {
    const large = Buffer.concat([png, Buffer.alloc(20 * 1024 * 1024)]);
    expect((await request.post("/api/upload", send("image/png", large))).status()).toBe(413);
  });

  test("rejects uploads from other sites", async ({ request }) => {
    const options = send("image/png", png, { "sec-fetch-site": "cross-site", origin: "https://example.com" });
    expect((await request.post("/api/upload", options)).status()).toBe(403);
  });

  test("reports a missing storage token for a valid image", async ({ request }) => {
    expect((await request.post("/api/upload", send("image/png", png))).status()).toBe(401);
  });
});
