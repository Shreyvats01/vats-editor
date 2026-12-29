import { expect, p, test } from "./lab";

const list = (type: string, ...items: (string | [string, ...object[]])[]) => ({
  type,
  content: items.map((item) => {
    const [text, ...rest] = typeof item === "string" ? [item] : item;
    return { type: type === "taskList" ? "taskItem" : "listItem", content: [p(text), ...rest] as never[] };
  }),
});
const outline = (text: string) => {
  const lines = text.split("\n").filter((line) => line.trim());
  const margin = Math.min(...lines.map((line) => line.length - line.trimStart().length));
  return lines.map((line) => line.slice(margin)).join("\n");
};

test.afterEach(async ({ lab }) => {
  expect(await lab.restarts()).toEqual([]);
  const ids = await lab.ids();
  expect(new Set(ids).size).toBe(ids.length);
});

test("makes lists, quotes, code and dividers while typing", async ({ lab }) => {
  await lab.open();
  await lab.type("- one");
  await lab.press("Enter");
  await lab.type("two");
  await lab.press("Tab");
  await lab.press("Enter");
  await lab.type("three");
  await lab.press("Shift+Tab");
  // Twice Enter leaves the list.
  await lab.press("Enter");
  await lab.press("Enter");
  await lab.type("[x] done");
  await lab.press("Enter");
  await lab.type("open");
  await lab.press("Enter");
  await lab.press("Enter");
  await lab.type("3. third");
  await lab.press("Enter");
  await lab.type("fourth");
  await lab.press("Enter");
  await lab.press("Enter");
  await lab.type("---");
  await lab.type("> quoted");
  await lab.press("Enter");
  await lab.press("Enter");
  await lab.type("```ts code");
  await lab.press("Enter");
  await lab.press("Tab");
  await lab.type("more");
  expect(await lab.outline()).toBe(
    outline(`
      - one
        - two
      - three
      [x] done
      [ ] open
      3. third
      4. fourth
      <horizontalRule>
      >
        quoted
      \` code
        more`),
  );
});

test("marks words while typing, and leaves other stars alone", async ({ lab }) => {
  await lab.open();
  await lab.type("a **bold** and `code` word");
  expect(await lab.blocks()).toEqual(["paragraph: a **bold** and **code** word"]);
  await lab.press("Enter");
  await lab.type("2 * 3 * 4 and snake_case_name");
  expect((await lab.blocks())[1]).toBe("paragraph: 2 * 3 * 4 and snake_case_name");
});

test("Backspace takes a bullet or heading away before it joins lines", async ({ lab }) => {
  await lab.open([p("start"), list("bulletList", "one", "two"), { ...p("title"), type: "heading" }]);
  await lab.cursorIn("two", 0);
  await lab.press("Backspace");
  expect(await lab.outline()).toBe("start\n- one\ntwo\n# title");
  await lab.cursorIn("title", 0);
  await lab.press("Backspace");
  expect(await lab.outline()).toBe("start\n- one\ntwo\ntitle");
  await lab.press("Backspace");
  expect(await lab.outline()).toBe("start\n- one\ntwotitle");
});

test("a block keeps its id whatever it turns into, and undo restores it", async ({ lab }) => {
  await lab.open([p("one"), p("two"), p("three")]);
  const ids = await lab.ids();
  await lab.cursorIn("two");
  for (const keys of ["Alt+1", "Shift+8", "Shift+9", "Shift+7", "Alt+0"]) {
    await lab.press(`ControlOrMeta+${keys}`);
    expect(await lab.ids(), keys).toEqual(ids);
  }
  await lab.type("!");
  expect(await lab.outline()).toBe("one\ntwo!\nthree");
  for (let i = 0; i < 6; i++) await lab.press("ControlOrMeta+z");
  expect(await lab.outline()).toBe("one\ntwo\nthree");
  expect(await lab.ids()).toEqual(ids);
});

test("a copy gets its own ids, which undo and redo keep", async ({ lab }) => {
  await lab.open([list("bulletList", ["one", list("bulletList", "below")], "two")]);
  const before = await lab.ids();
  await lab.cursorIn("one");
  await lab.press("ControlOrMeta+d");
  const after = await lab.ids();
  expect(await lab.outline()).toBe("- one\n  - below\n- one\n  - below\n- two");
  expect(after).toEqual([before[0], before[1], after[2], after[3], before[2]]);
  await lab.press("ControlOrMeta+z");
  expect(await lab.ids()).toEqual(before);
  await lab.press("ControlOrMeta+Shift+z");
  expect(await lab.ids()).toEqual(after);
  await lab.press("ControlOrMeta+z");
  expect(await lab.outline()).toBe("- one\n  - below\n- two");
});

test("moves a block with the keyboard, and the cursor stays in it", async ({ lab }) => {
  await lab.open([p("one"), p("two"), list("bulletList", "a", "b")]);
  await lab.cursorIn("two", 1);
  await lab.press("ControlOrMeta+Shift+ArrowUp");
  await lab.type("-");
  expect(await lab.outline()).toBe("t-wo\none\n- a\n- b");
  await lab.cursorIn("a");
  await lab.press("ControlOrMeta+Shift+ArrowUp");
  await lab.type("!");
  expect(await lab.outline()).toBe("t-wo\n- a!\none\n- b");
});

test("Escape selects blocks, and the keyboard works on all of them", async ({ lab, page }) => {
  await lab.open([p("one"), p("two"), p("three"), p("four")]);
  const selected = page.locator(".vats-selected");
  await lab.cursorIn("two");
  await lab.press("Escape");
  await expect(selected).toHaveText(["two"]);
  await lab.press("Shift+ArrowDown");
  await expect(selected).toHaveText(["two", "three"]);
  // Typing does not replace whole blocks by accident.
  await lab.type("x");
  await lab.press("ControlOrMeta+Shift+ArrowUp");
  await expect(selected).toHaveText(["two", "three"]);
  expect(await lab.outline()).toBe("two\nthree\none\nfour");
  await lab.press("ControlOrMeta+Shift+8");
  await expect(selected).toHaveText(["two", "three"]);
  expect(await lab.outline()).toBe("- two\n- three\none\nfour");
  await lab.press("ControlOrMeta+z");
  await expect(selected).toHaveText(["two", "three"]);
  await lab.press("Shift+ArrowUp");
  await expect(selected).toHaveText(["two"]);
  await lab.press("ArrowDown");
  await expect(selected).toHaveText(["three"]);
  await lab.press("Backspace");
  expect(await lab.outline()).toBe("two\none\nfour");
  await lab.press("ControlOrMeta+z");
  await expect(selected).toHaveText(["three"]);
  await lab.press("Enter");
  await expect(selected).toHaveCount(0);
  await lab.type("!");
  expect(await lab.outline()).toBe("two\nthree!\none\nfour");
});

test("Escape after Shift and the down arrow selects one line", async ({ lab, page }) => {
  await lab.open([p("one"), p("two"), p("three")]);
  await lab.select(1, 6);
  await lab.press("Escape");
  await expect(page.locator(".vats-selected")).toHaveText(["one"]);
});

test("the keyboard of a phone works on selected blocks", async ({ lab, page }) => {
  await lab.open([p("one"), p("two"), p("three")]);
  const send = (inputType: string) =>
    page.evaluate((inputType) => {
      const event = new InputEvent("beforeinput", { inputType, bubbles: true, cancelable: true });
      document.querySelector(".ProseMirror")?.dispatchEvent(event);
      return event.defaultPrevented;
    }, inputType);
  await lab.cursorIn("two");
  await lab.press("Escape");
  expect(await send("insertParagraph")).toBe(true);
  await expect(page.locator(".vats-selected")).toHaveCount(0);
  await lab.press("Escape");
  expect(await send("deleteContentBackward")).toBe(true);
  expect(await lab.outline()).toBe("one\nthree");
});

test("Enter acts at once in code and on selected blocks, and only once", async ({ lab, page }) => {
  await lab.open([{ type: "codeBlock", content: [{ type: "text", text: "a" }] }, p("end")]);
  await lab.cursorIn("a");
  await lab.press("Enter");
  await page.keyboard.press("b");
  expect(await lab.blocks()).toEqual(["codeBlock: a\nb", "paragraph: end"]);
  await lab.cursorIn("end");
  await lab.press("Escape");
  await lab.press("Enter");
  await expect(page.locator(".vats-selected")).toHaveCount(0);
  // ProseMirror gives iPhones 200 ms to handle Enter themselves.
  await page.waitForTimeout(300);
  expect(await lab.blocks()).toEqual(["codeBlock: a\nb", "paragraph: end"]);
});

test("Shift and Enter break the line once, and never start a paragraph", async ({ lab, page }) => {
  await lab.open([p("one"), p("two")]);
  await lab.cursorIn("one");
  await lab.press("Shift+Enter");
  await page.waitForTimeout(300);
  await lab.type("x");
  await lab.press("Shift+Enter");
  await page.keyboard.press("y");
  await page.waitForTimeout(300);
  expect(await lab.blocks()).toEqual(["paragraph: one<br>x<br>y", "paragraph: two"]);
  await lab.press("Shift+Enter");
  await lab.press("Enter");
  await lab.type("z");
  expect(await lab.blocks()).toEqual(["paragraph: one<br>x<br>y<br>", "paragraph: z", "paragraph: two"]);
});

test("no Enter gets lost between lines of one letter", async ({ lab, page }) => {
  await lab.open([p("one"), p("two")]);
  await lab.cursorIn("one");
  // As fast as it goes, and then slower than the 200 ms after which ProseMirror steps in on iPhones.
  for (const pause of [0, 300]) {
    for (const key of ["Enter", "a", "Enter", "b", "Shift+Enter", "c", "Shift+Enter", "d", "Enter", "e"]) {
      await page.keyboard.press(key);
      if (pause) await page.waitForTimeout(pause);
    }
  }
  await page.waitForTimeout(300);
  const lines = ["paragraph: a", "paragraph: b<br>c<br>d", "paragraph: e"];
  expect(await lab.blocks()).toEqual(["paragraph: one", ...lines, ...lines, "paragraph: two"]);
});

test("selected blocks grow out of a list one level at a time", async ({ lab, page }) => {
  await lab.open([p("top"), list("bulletList", ["a", list("bulletList", "b", "c")], "d"), p("end")]);
  const selected = page.locator(".vats-selected");
  await lab.cursorIn("b");
  await lab.press("Escape");
  await expect(selected).toHaveText(["b"]);
  await lab.press("Shift+ArrowDown");
  await expect(selected).toHaveText(["b", "c"]);
  await lab.press("Shift+ArrowDown");
  await expect(selected).toHaveText(["abc", "d"]);
  await lab.press("Shift+ArrowDown");
  await expect(selected).toHaveCount(2);
  await expect(selected.last()).toHaveText("end");
  await lab.press("ArrowUp");
  await expect(selected).toHaveText(["top"]);
  for (const text of ["abc", "b", "c", "d", "end", "end"]) {
    await lab.press("ArrowDown");
    await expect(selected).toHaveText([text]);
  }
});

test("a click ticks a task, and undo takes it back", async ({ lab, page }) => {
  await lab.open([list("taskList", "one", "two")]);
  const boxes = page.getByRole("checkbox");
  await boxes.nth(1).click();
  await expect(boxes.nth(1)).toBeChecked();
  expect(await lab.outline()).toBe("[ ] one\n[x] two");
  await lab.surface.focus();
  await lab.press("ControlOrMeta+z");
  await expect(boxes.nth(1)).not.toBeChecked();
});

test("Tab leaves the editor where it has nothing to indent", async ({ lab, page }) => {
  await lab.open([p("text")]);
  await page.evaluate(() => {
    const next = document.createElement("button");
    next.textContent = "After the editor";
    document.querySelector("#editor")?.after(next);
  });
  await lab.press("Tab");
  await expect(page.getByRole("button", { name: "After the editor" })).toBeFocused();
});

test("stays in step through a long run of random block commands", async ({ lab, page }) => {
  test.setTimeout(90_000);
  await lab.open([p("one"), list("bulletList", "two", ["three", list("taskList", "four", "five")]), p("six")]);
  let seed = 11;
  const below = (limit: number) => {
    seed = (seed * 48271) % 2147483647;
    return seed % limit;
  };
  const mod = ["b", "d", "z", "z", "Shift+z", "Alt+1", "Alt+0", "Alt+c", "Shift+7", "Shift+8", "Shift+9", "Shift+b"];
  const keys = [
    ...["Enter", "Enter", "Backspace", "Delete", "Tab", "Shift+Tab", "ArrowUp", "ArrowDown", "Home", "End"],
    ...["Escape", "Escape", "Shift+ArrowUp", "Shift+ArrowDown", "Shift+ArrowLeft"],
    ...[...mod, "Shift+ArrowUp", "Shift+ArrowDown"].map((key) => `ControlOrMeta+${key}`),
  ];
  for (let i = 0; i < 500; i++) {
    if (below(3) === 0) {
      for (const char of ["a", "word", "- ", "1. ", "[] ", "> ", "**b**", "\u{1F600}"][below(8)] ?? "") {
        await page.keyboard.insertText(char);
      }
    } else await lab.press(keys[below(keys.length)] ?? "Enter");
    if (i % 25 === 0) {
      await lab.surface.focus();
      await lab.expectInStep();
      const ids = await lab.ids();
      expect(new Set(ids).size).toBe(ids.length);
    }
  }
});
