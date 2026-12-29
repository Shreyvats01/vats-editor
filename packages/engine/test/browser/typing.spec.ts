import { expect, p, test } from "./lab";

test.afterEach(async ({ lab }, info) => {
  if (!info.title.startsWith("recovers")) expect(await lab.restarts()).toEqual([]);
});

test("types, splits and joins paragraphs", async ({ lab }) => {
  await lab.open();
  await lab.type("One line");
  await lab.press("Enter");
  await lab.type("Two");
  await lab.press("Home");
  await lab.press("Backspace");
  expect(await lab.blocks()).toEqual(["paragraph: One lineTwo"]);
});

test("makes a selection bold and back, and keeps it selected", async ({ lab }) => {
  await lab.open([p("some bold words")]);
  await lab.select(6, 10);
  await lab.press("ControlOrMeta+b");
  expect(await lab.blocks()).toEqual(["paragraph: some **bold** words"]);
  expect(await lab.selection()).toEqual([6, 10]);
  await lab.press("ControlOrMeta+b");
  expect(await lab.blocks()).toEqual(["paragraph: some bold words"]);
});

test("types in bold when nothing is selected", async ({ lab }) => {
  await lab.open([p("one ")]);
  await lab.select(5);
  await lab.press("ControlOrMeta+b");
  await lab.type("two");
  await lab.press("ControlOrMeta+b");
  await lab.type(" three");
  expect(await lab.blocks()).toEqual(["paragraph: one **two** three"]);
});

test("makes headings from the keyboard, and Enter returns to text", async ({ lab }) => {
  await lab.open();
  await lab.type("## Title");
  await lab.press("Enter");
  await lab.type("Text");
  await lab.press("ControlOrMeta+Alt+1");
  await lab.press("Enter");
  await lab.type("More");
  expect(await lab.blocks()).toEqual(["heading 2: Title", "heading 1: Text", "paragraph: More"]);
});

test("the toolbar works without taking the cursor away", async ({ lab, page }) => {
  await lab.open([p("a line")]);
  await lab.select(7);
  await page.getByRole("button", { name: "Heading" }).click();
  await lab.type(" goes on");
  await expect(page.getByRole("button", { name: "Heading" })).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "Text", exact: true }).click();
  expect(await lab.blocks()).toEqual(["paragraph: a line goes on"]);
});

test("undo takes back a burst of typing at once, and redo returns it", async ({ lab }) => {
  await lab.open();
  await lab.type("first");
  await lab.page.waitForTimeout(700);
  await lab.type(" second");
  await lab.press("ControlOrMeta+z");
  expect(await lab.blocks()).toEqual(["paragraph: first"]);
  await lab.press("ControlOrMeta+z");
  expect(await lab.blocks()).toEqual(["paragraph: "]);
  await lab.press("ControlOrMeta+Shift+z");
  await lab.press("ControlOrMeta+Shift+z");
  expect(await lab.blocks()).toEqual(["paragraph: first second"]);
  expect(await lab.selection()).toEqual([13, 13]);
});

test("undo puts the selection back where it was", async ({ lab }) => {
  await lab.open([p("replace this word"), p("other")]);
  await lab.select(9, 13);
  await lab.type("that");
  await lab.select(22);
  await lab.press("ControlOrMeta+z");
  expect(await lab.blocks()).toEqual(["paragraph: replace this word", "paragraph: other"]);
  expect(await lab.selection()).toEqual([9, 13]);
});

test("undoes a heading and bold made by the engine", async ({ lab }) => {
  await lab.open([p("a title")]);
  await lab.select(3, 8);
  await lab.press("ControlOrMeta+b");
  await lab.press("ControlOrMeta+Alt+3");
  expect(await lab.blocks()).toEqual(["heading 3: a **title**"]);
  await lab.press("ControlOrMeta+z");
  await lab.press("ControlOrMeta+z");
  expect(await lab.blocks()).toEqual(["paragraph: a title"]);
});

test("keeps what is typed before the engine has loaded, and can undo it", async ({ lab, page }) => {
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/*.wasm", async (route) => {
    await held;
    await route.continue();
  });
  await page.goto("/");
  await lab.load([p()]);
  await lab.type("Typed early");
  await lab.select(1, 6);
  await lab.press("ControlOrMeta+b");
  expect(await lab.blocks()).toEqual(["paragraph: Typed early"]);
  release();
  // The command from before the engine was there runs as soon as it is.
  await expect.poll(() => lab.blocks()).toEqual(["paragraph: **Typed** early"]);
  await lab.press("ControlOrMeta+z");
  await lab.press("ControlOrMeta+z");
  expect(await lab.blocks()).toEqual(["paragraph: "]);
});

test("handles emoji and other scripts", async ({ lab, page, browserName }) => {
  await lab.open();
  await page.keyboard.insertText("日本語 😀👩‍👩‍👧‍👦 नमस्ते שלום");
  await lab.press("Enter");
  // A simulated iPhone takes 200 ms to handle Enter. See speed.spec.ts.
  await page.waitForTimeout(250);
  await page.keyboard.insertText("🇮🇳");
  await lab.press("Backspace");
  const [first, second] = await lab.blocks();
  expect(first).toBe("paragraph: 日本語 😀👩‍👩‍👧‍👦 नमस्ते שלום");
  // How much of a flag one Backspace removes is up to the browser, but never half a character.
  expect(second?.isWellFormed(), browserName).toBe(true);
});

test("pastes rich text", async ({ lab, page }) => {
  await lab.open([p("before after")]);
  await lab.select(8);
  await page.evaluate(() => {
    const clipboardData = new DataTransfer();
    clipboardData.setData("text/html", "<h2>Pasted</h2><p>with <b>bold</b><br>text</p>");
    const { view } = window.lab.linked;
    view.pasteHTML(clipboardData.getData("text/html"));
  });
  expect(await lab.blocks()).toEqual(["paragraph: before Pasted", "paragraph: with **bold**<br>textafter"]);
  await lab.press("ControlOrMeta+z");
  expect(await lab.blocks()).toEqual(["paragraph: before after"]);
});

test("recovers when the engine refuses an edit", async ({ lab, page }) => {
  await lab.open([p("an emoji 😀 here")]);
  // Browsers never cut an emoji in half, but a careless extension could.
  await page.evaluate(() => {
    const { view } = window.lab.linked;
    view.dispatch(view.state.tr.delete(11, 13));
  });
  expect(await lab.restarts()).toHaveLength(1);
  await lab.select(1);
  await lab.type("Still works: ");
  await lab.press("ControlOrMeta+z");
  expect((await lab.blocks())[0]).toMatch(/^paragraph: an emoji/);
  // The page now holds half an emoji, which the engine keeps as a replacement character.
  await lab.load([p("a clean page")]);
  await page.evaluate(() => window.lab.linked.ready);
});

test("recovers when the engine crashes", async ({ lab, page }) => {
  await page.addInitScript(() => {
    const original = WebAssembly.instantiateStreaming;
    WebAssembly.instantiateStreaming = async (...args) => {
      const { module, instance } = await original(...args);
      const exports = { ...instance.exports };
      // After a crash nothing in the old engine can be trusted, so everything keeps failing until it is replaced.
      for (const name of ["engine_apply", "engine_new"]) {
        const real = exports[name] as (...args: unknown[]) => unknown;
        exports[name] = (...args: unknown[]) => {
          if ("crash" in window) throw new WebAssembly.RuntimeError("unreachable");
          return real(...args);
        };
      }
      return { module, instance: { exports } };
    };
  });
  await lab.open([p("start")]);
  await lab.select(6);
  await lab.type(" one");
  await page.evaluate(() => Object.assign(window, { crash: true }));
  await lab.type(" two");
  expect(await lab.restarts()).toEqual(["RuntimeError: unreachable"]);
  await lab.expectInStep();
  await lab.select(1, 6);
  await lab.press("ControlOrMeta+b");
  await lab.press("ControlOrMeta+z");
  expect(await lab.blocks()).toEqual(["paragraph: start one two"]);
});

test("stays in step through a long run of random keys", async ({ lab, page }) => {
  test.setTimeout(90_000);
  await lab.open([p("Some words to start with"), p("and a second line"), p("a third")]);
  let seed = 7;
  const below = (limit: number) => {
    seed = (seed * 48271) % 2147483647;
    return seed % limit;
  };
  const keys = [
    ...["Enter", "Backspace", "Backspace", "Delete", "Shift+Enter", "ArrowLeft", "ArrowUp", "ArrowDown", "Home", "End"],
    ...["Shift+ArrowLeft", "Shift+ArrowRight", "Shift+ArrowUp", "Shift+ArrowDown", "Shift+Home", "Shift+End"],
    ...["ControlOrMeta+b", "ControlOrMeta+Alt+1", "ControlOrMeta+Alt+0", "ControlOrMeta+z", "ControlOrMeta+Shift+z"],
  ];
  for (let i = 0; i < 400; i++) {
    if (below(2)) await page.keyboard.insertText(["a", " ", "word ", "# ", "é", "😀", "日本"][below(7)] ?? "");
    else await lab.press(keys[below(keys.length)] ?? "Enter");
    if (i % 40 === 0) await lab.expectInStep();
  }
});
