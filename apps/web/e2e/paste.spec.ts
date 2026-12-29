import { expect, test } from "./editor";

for (const text of [
  "See https://www.dropbox.com/s/abc123/report.pdf for details",
  "Watch netflix.com/title/8010 tonight",
  "Track it at https://www.fedex.com/track/status/12345 today",
  "Follow https://x.com/someuser for updates",
]) {
  test(`keeps the link intact: ${text}`, async ({ editor }) => {
    await editor.setContent("<p></p>");
    await editor.paste({ "text/plain": text });
    expect(await editor.blocks()).toEqual([`paragraph: ${text}`]);
    expect(await editor.nodes("twitter")).toHaveLength(0);
  });
}

for (const url of ["https://x.com/user/status/1800145949580517852", "https://twitter.com/user/status/1800145949580517852"]) {
  test(`still embeds a post: ${url}`, async ({ editor }) => {
    await editor.setContent("<p></p>");
    await editor.paste({ "text/plain": url });
    expect((await editor.nodes("twitter")).map((node) => node.attrs?.src)).toEqual([url]);
  });
}

test("an embed without a post shows its link instead of nothing", async ({ editor }) => {
  await editor.setContent({ type: "doc", content: [{ type: "twitter", attrs: { src: "https://x.com/someuser" } }] });
  await expect(editor.surface.getByRole("link", { name: "https://x.com/someuser" })).toBeVisible();
});

test("keeps the text when the clipboard also holds a picture of it", async ({ editor }) => {
  await editor.setContent("<p></p>");
  await editor.paste({
    files: [{ name: "preview.png" }],
    "text/html": "<p>Quarterly numbers</p>",
    "text/plain": "Quarterly numbers",
  });
  expect(await editor.blocks()).toEqual(["paragraph: Quarterly numbers"]);
});

test("uploads an image copied from a web page", async ({ editor }) => {
  await editor.setContent("<p></p>");
  await editor.paste({ files: [{ name: "a.png" }], "text/html": '<img src="https://example.com/a.png">' });
  await expect.poll(async () => (await editor.nodes("image")).length).toBe(1);
  expect((await editor.nodes("image"))[0]?.attrs?.src).toMatch(/^data:image\/png/);
});
