import { type Lab, expect, p, test } from "./lab";

type Clipboard = Record<string, string>;

/** Pastes as other programs do, without needing them. */
const paste = (lab: Lab, data: Clipboard) =>
  lab.page.evaluate((data) => {
    const clipboardData = new DataTransfer();
    for (const [type, value] of Object.entries(data)) clipboardData.setData(type, value);
    const event = new ClipboardEvent("paste", { bubbles: true, cancelable: true });
    // Firefox leaves the clipboard of an event that a page made itself empty.
    Object.defineProperty(event, "clipboardData", { value: clipboardData });
    window.lab.linked.view.dom.dispatchEvent(event);
  }, data);
const html = (lab: Lab, html: string) => paste(lab, { "text/html": html, "text/plain": "plain" });
const markdown = (lab: Lab) => lab.page.evaluate(() => window.lab.editor.export("markdown"));
/** The converter loads as soon as the editor is used. */
const prepare = async (lab: Lab, content?: Parameters<Lab["open"]>[0]) => {
  await lab.open(content);
  await markdown(lab);
};

test.afterEach(async ({ lab }) => {
  expect(await lab.restarts()).toEqual([]);
  const ids = await lab.ids();
  expect(new Set(ids).size).toBe(ids.length);
  expect(ids.length).toBeGreaterThan(0);
});

test("pasted pages become blocks", async ({ lab }) => {
  await prepare(lab);
  await html(lab, "<h2>Title</h2><ul><li>one<ul><li>inner</li></ul></li><li>two</li></ul><pre>a\n  b</pre><p>end</p>");
  await lab.type("!");
  expect(await markdown(lab)).toBe("## Title\n\n- one\n  - inner\n- two\n\n```\na\n  b\n```\n\nend!\n");
  await lab.press("ControlOrMeta+z");
  await lab.press("ControlOrMeta+z");
  expect(await lab.blocks()).toEqual(["paragraph: "]);
});

test("pasted words join the line they are put in", async ({ lab }) => {
  await prepare(lab, [p("before after")]);
  await lab.select(8);
  await html(lab, '<b style="font-weight:normal"><p><span style="font-weight:700">bold</span> words</p></b>');
  expect(await lab.blocks()).toEqual(["paragraph: before **bold** wordsafter"]);
  await html(lab, "<p>one</p><p>two</p>");
  expect(await lab.blocks()).toEqual(["paragraph: before **bold** wordsone", "paragraph: twoafter"]);
});

test("pasting into the middle of a list keeps the list", async ({ lab }) => {
  const item = (text: string) => ({ type: "listItem", content: [p(text)] });
  await prepare(lab, [{ type: "bulletList", content: [item("first"), item(""), item("last")] }]);
  await lab.press("ArrowDown");
  await lab.cursorIn("");
  await html(lab, "<ul><li>a</li><li>b</li></ul>");
  expect(await lab.outline()).toBe("- first\n- a\n- b\n- last");
});

test("a paste replaces selected blocks and nothing else", async ({ lab }) => {
  await prepare(lab, [p("before"), p("selected"), p("after")]);
  await lab.cursorIn("selected");
  await lab.press("Escape");
  await html(lab, "<h2>Title</h2><ul><li>item</li></ul>");
  expect(await lab.outline()).toBe("before\n# Title\n- item\nafter");
  await lab.press("ControlOrMeta+z");
  expect(await lab.outline()).toBe("before\nselected\nafter");

  await lab.press("ControlOrMeta+a");
  await html(lab, "<ul><li>item</li></ul><p>end</p>");
  expect(await lab.outline()).toBe("- item\nend");
});

test("a pasted picture or divider does not replace the text around it", async ({ lab }) => {
  await prepare(lab, [p("text")]);
  await lab.cursorIn("text");
  await html(lab, "<hr>");
  expect((await lab.outline()).split("\n").slice(0, 2)).toEqual(["text", "<horizontalRule>"]);
});

test("code stays code", async ({ lab }) => {
  const code = "if (a) {\n  b();\n}\n";
  const vscode = { "text/html": "<div>coloured</div>", "vscode-editor-data": '{"version":1,"mode":"typescript"}' };
  await prepare(lab);
  await paste(lab, { ...vscode, "text/plain": code });
  expect(await markdown(lab)).toBe(`\`\`\`typescript\n${code}\`\`\`\n`);
  // Into code, everything goes as plain text.
  await paste(lab, { "text/html": "<h1>x</h1>", "text/plain": "# x" });
  expect(await markdown(lab)).toBe("```typescript\nif (a) {\n  b();\n}# x\n```\n");
  // A single line is no program.
  await lab.load([p("call ")]);
  await lab.cursorIn("call ");
  await paste(lab, { ...vscode, "text/plain": "b()" });
  expect(await lab.blocks()).toEqual(["paragraph: call b()"]);
});

test("Markdown is recognised, and other text is left alone", async ({ lab }) => {
  await prepare(lab);
  await paste(lab, { "text/plain": "# Title\n\n- [x] done\n- [ ] open\n\nSome **bold** text" });
  expect(await lab.outline()).toBe("# Title\n[x] done\n[ ] open\nSome bold text");
  for (const text of ["5 * 3 * 2 = 30", "snake_case_name", "- just a dash", "#hashtag", "a | b", "1984. A year"]) {
    await lab.load();
    await paste(lab, { "text/plain": text });
    expect(await lab.blocks()).toEqual([`paragraph: ${text}`]);
  }
  await lab.load();
  await paste(lab, { "text/plain": "line\nanother" });
  expect(await lab.blocks()).toEqual(["paragraph: line", "paragraph: another"]);
});

test("copying between editors keeps everything", async ({ lab, browserName }) => {
  await prepare(lab, [
    { type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "Title" }] },
    { type: "codeBlock", attrs: { language: "ts" }, content: [{ type: "text", text: "a" }] },
    p("end"),
  ]);
  test.skip(browserName === "webkit", "Playwright has no clipboard in WebKit");
  await lab.press("ControlOrMeta+a");
  await lab.press("ControlOrMeta+c");
  await lab.press("ArrowRight");
  await lab.press("Enter");
  await lab.press("ControlOrMeta+v");
  const once = "## Title\n\n```ts\na\n```\n\nend\n";
  await expect.poll(() => markdown(lab)).toBe(`${once}\n${once}`);
});

test("pastes what the browser itself copied from another page", async ({ lab, browserName }) => {
  await prepare(lab);
  test.skip(browserName === "webkit", "Playwright has no clipboard in WebKit");
  await lab.page.evaluate(() => {
    const other = document.createElement("article");
    other.innerHTML = "<h2>Title</h2><p>Some <b>bold</b> and <i>italic</i> text</p><ul><li>one</li><li>two</li></ul>";
    document.body.append(other);
    (document.activeElement as HTMLElement).blur();
    getSelection()?.selectAllChildren(other);
  });
  await lab.press("ControlOrMeta+c");
  await lab.page.evaluate(() => window.lab.linked.view.focus());
  await lab.press("ControlOrMeta+v");
  await expect.poll(() => markdown(lab)).toBe("## Title\n\nSome **bold** and *italic* text\n\n- one\n- two\n");
});

test("pasting before the converter has loaded still lands in the right place", async ({ lab }) => {
  let allow = () => {};
  const allowed = new Promise<void>((resolve) => {
    allow = resolve;
  });
  await lab.page.route("**/vats_convert_wasm_bg.wasm", async (route) => {
    await allowed;
    await route.continue();
  });
  await lab.open([p("start end")]);
  await lab.select(7);
  await html(lab, "<b>middle</b> ");
  await lab.select(1);
  await lab.type("The ");
  expect(await lab.blocks()).toEqual(["paragraph: The start end"]);
  allow();
  await expect.poll(() => lab.blocks()).toEqual(["paragraph: The start **middle**end"]);
});

test("without the converter, pasting still works", async ({ lab }) => {
  await lab.page.route("**/vats_convert_wasm_bg.wasm", (route) => route.abort());
  await lab.open();
  await html(lab, "<h1>Title</h1><p>text</p>");
  await expect.poll(() => lab.blocks()).toEqual(["heading 1: Title", "paragraph: text"]);
});

test("replaces the whole page, and undo brings it back", async ({ lab }) => {
  await prepare(lab, [p("old")]);
  await lab.page.evaluate(() => window.lab.editor.import("# New\n\n- a", "markdown"));
  expect(await lab.outline()).toBe("# New\n- a");
  expect(await lab.page.evaluate(() => window.lab.editor.export("html"))).toBe("<h1>New</h1>\n<ul><li>a</li></ul>");
  await lab.press("ControlOrMeta+z");
  expect(await lab.outline()).toBe("old");
});
