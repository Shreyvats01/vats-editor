import { expect, p, test } from "./lab";

const search = (page: import("@playwright/test").Page) => ({
  find: (text: string) => page.evaluate((text) => window.lab.editor.search.find(text), text),
  run: (action: "next" | "previous" | "clear") => page.evaluate((name) => window.lab.editor.search[name](), action),
  replace: (text: string) => page.evaluate((text) => window.lab.editor.search.replace(text), text),
  replaceAll: (text: string) => page.evaluate((text) => window.lab.editor.search.replaceAll(text), text),
  marked: page.locator(".vats-match"),
  current: page.locator(".vats-match-current"),
});

test("finds text, and goes from match to match", async ({ lab, page }) => {
  const { find, run, marked, current } = search(page);
  await lab.open([p("a fox and a Fox"), p("no match"), p("foxes")]);
  await lab.select(8);
  await find("fox");
  await expect(marked).toHaveText(["fox", "Fox", "fox"]);
  // It starts at the cursor.
  await expect(current).toHaveText("Fox");
  await run("next");
  await run("next");
  expect(await lab.selection()).toEqual([3, 6]);
  await run("previous");
  expect(await lab.selection()).toEqual([28, 31]);
  await run("clear");
  await expect(marked).toHaveCount(0);
});

test("matches keep up with typing, undo and commands", async ({ lab, page }) => {
  const { find, marked } = search(page);
  await lab.open([p("one two"), p("two")]);
  await find("two");
  await lab.select(1);
  await lab.type("two ");
  await expect(marked).toHaveCount(3);
  await lab.press("ControlOrMeta+d");
  await expect(marked).toHaveCount(5);
  await lab.press("ControlOrMeta+z");
  await lab.press("ControlOrMeta+z");
  await expect(marked).toHaveCount(2);
  // In the middle of a match, so that it no longer is one.
  await lab.select(6);
  await lab.type("-");
  await expect(marked).toHaveText(["two"]);
});

test("replaces one match at a time, and then all of them", async ({ lab, page }) => {
  const { find, replace, replaceAll, marked, current } = search(page);
  await lab.open([p("cat cat"), p("cat, cat")]);
  await find("cat");
  await replace("catcat");
  expect(await lab.blocks()).toEqual(["paragraph: catcat cat", "paragraph: cat, cat"]);
  // What was just put in is not replaced again.
  await expect(current).toHaveText("cat");
  await replace("dog");
  expect(await lab.blocks()).toEqual(["paragraph: catcat dog", "paragraph: cat, cat"]);
  await replaceAll("cow");
  expect(await lab.blocks()).toEqual(["paragraph: cowcow dog", "paragraph: cow, cow"]);
  await expect(marked).toHaveCount(0);
  await lab.surface.focus();
  await lab.press("ControlOrMeta+z");
  expect(await lab.blocks()).toEqual(["paragraph: catcat dog", "paragraph: cat, cat"]);
  await expect(marked).toHaveCount(4);
});

test("searches once the engine has loaded", async ({ lab, page }) => {
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/*.wasm", async (route) => {
    await held;
    await route.continue();
  });
  await page.goto("/");
  await lab.load([p("early bird")]);
  await search(page).find("bird");
  await expect(search(page).marked).toHaveCount(0);
  release();
  await expect(search(page).marked).toHaveText(["bird"]);
});

test("stays usable with thousands of matches", async ({ lab, page }) => {
  await lab.open(Array.from({ length: 1000 }, () => p("the cat and the dog and the bird and the fish and the end")));
  const times = await page.evaluate(() => {
    const { editor, linked } = window.lab;
    const time = (action: () => void) => {
      const start = performance.now();
      action();
      return Math.round(performance.now() - start);
    };
    return {
      search: time(() => linked.find("the")),
      find: time(() => editor.search.find("the")),
      type: time(() => linked.view.dispatch(linked.view.state.tr.insertText("x"))),
      next: time(() => editor.search.next()),
      replaceAll: time(() => editor.search.replaceAll("a")),
      undo: time(() => editor.undo()),
      matches: editor.search.state.matches.length,
    };
  });
  test.info().annotations.push({ type: "times", description: JSON.stringify(times) });
  if (process.env.SHOW) console.log(times);
  // The first match was selected, and typed over. Undo brings back all but that one.
  expect(times.matches).toBe(4999);
  expect(times.replaceAll).toBeLessThan(5000);
});
