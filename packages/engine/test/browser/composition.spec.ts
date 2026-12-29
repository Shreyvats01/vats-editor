import type { CDPSession } from "@playwright/test";
import { expect, p, test } from "./lab";

// Only Chromium lets a test act as an input method. Real phones are checked by hand with the lab page.
test.skip(({ browserName }) => browserName !== "chromium", "needs Chromium's input method controls");

const compose = async (session: CDPSession, ...stages: string[]) => {
  for (const text of stages) {
    await session.send("Input.imeSetComposition", { text, selectionStart: text.length, selectionEnd: text.length });
    // Longer than the half second after which undo starts a new group.
    await new Promise((resolve) => setTimeout(resolve, 600));
  }
  await session.send("Input.insertText", { text: stages.at(-1) ?? "" });
};

test("composes Japanese, and undo takes the whole word back", async ({ lab, page }) => {
  await lab.open([p("before ")]);
  await lab.select(8);
  const session = await page.context().newCDPSession(page);
  await compose(session, "に", "にほん", "日本");
  expect(await lab.blocks()).toEqual(["paragraph: before 日本"]);
  await lab.press("ControlOrMeta+z");
  expect(await lab.blocks()).toEqual(["paragraph: before "]);
});

test("composes inside bold text", async ({ lab, page }) => {
  await lab.open([{ type: "paragraph", content: [{ type: "text", text: "bold", marks: [{ type: "bold" }] }] }]);
  await lab.select(5);
  const session = await page.context().newCDPSession(page);
  await compose(session, "ㅎ", "하", "한");
  expect(await lab.blocks()).toEqual(["paragraph: **bold한**"]);
});

test("replaces a word the way autocorrect does", async ({ lab, page }) => {
  await lab.open([p("teh fox")]);
  await lab.select(1, 4);
  const session = await page.context().newCDPSession(page);
  await compose(session, "the");
  expect(await lab.blocks()).toEqual(["paragraph: the fox"]);
  await lab.press("ControlOrMeta+z");
  expect(await lab.blocks()).toEqual(["paragraph: teh fox"]);
});
