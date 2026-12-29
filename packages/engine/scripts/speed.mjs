// Measures typing in a long document. Run it on a quiet machine: pnpm --filter @vats-editor/engine speed
import { spawn } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, devices } from "@playwright/test";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const port = "3210";
const server = spawn("node", ["scripts/build-lab.mjs", "--serve"], {
  cwd: root,
  env: { ...process.env, LAB_PORT: port },
});
const text = "the quick brown fox jumps over the lazy dog and keeps running through the long grass until evening";
const at = (values, share) => values[Math.floor(values.length * share)] ?? 0;

const measure = async (browser, blocks, slowdown, place, device = {}) => {
  const page = await browser.newPage(device);
  await page.goto(`http://localhost:${port}`);
  await page.evaluate(
    async ([blocks, place]) => {
      const sentence =
        "Lorem ipsum dolor sit amet consectetur adipiscing elit sed do eiusmod tempor incididunt ut labore. ";
      const block = (i) => {
        const content = (text) => [{ type: "text", text }];
        if (i % 10 === 0) return { type: "heading", attrs: { level: 2 }, content: content(`Section ${i}`) };
        if (i % 25 === 3) return { type: "codeBlock", content: content("const a = 1;\n".repeat(8)) };
        return { type: "paragraph", content: content(sentence.repeat(3)) };
      };
      const { lab } = window;
      lab.load({ type: "doc", content: Array.from({ length: blocks }, (_, i) => block(i)) });
      await window.lab.linked.ready;
      const { view } = window.lab.linked;
      const { doc, selection, tr } = view.state;
      const pos = place === "end" ? doc.content.size - 1 : doc.child(0).nodeSize + 1;
      view.dispatch(tr.setSelection(selection.constructor.near(doc.resolve(pos))).scrollIntoView());
      view.focus();
      window.keydowns = [];
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) if (entry.name === "keydown") window.keydowns.push(entry.duration);
      }).observe({ type: "event", durationThreshold: 16 });
    },
    [blocks, place],
  );
  await page.waitForTimeout(800);
  const session = await page.context().newCDPSession(page);
  await session.send("Emulation.setCPUThrottlingRate", { rate: slowdown });
  await page.keyboard.type(text, { delay: 60 });
  await page.waitForTimeout(500);
  const { work, keydowns } = await page.evaluate(() => ({ work: window.lab.keys, keydowns: window.keydowns }));
  await page.close();
  const ascending = (values) => [...values].sort((a, b) => a - b);
  const describe = (values, unit = (value) => `${value.toFixed(1)} ms`) =>
    `typical ${unit(at(values, 0.5))}, 95% within ${unit(at(values, 0.95))}, worst ${unit(values.at(-1))}`;
  const sorted = ascending(work);
  // The browser only reports keys that took 16 ms or longer, so the rest count as 0.
  const painted = ascending([...keydowns, ...Array(Math.max(0, text.length - keydowns.length)).fill(0)]);
  console.log(`${blocks} blocks, ${slowdown}x slower CPU, cursor at the ${place}`);
  console.log(`  work per key:   ${describe(sorted)}`);
  console.log(`  until painted:  ${describe(painted, (value) => (value < 16 ? "under 16 ms" : `${value} ms`))}`);
  const work95 = at(sorted, 0.95);
  return work95;
};

try {
  await new Promise((resolve) => setTimeout(resolve, 1500));
  const browser = await chromium.launch();
  const budgeted = await measure(browser, 1000, 1, "end");
  await measure(browser, 1000, 1, "start");
  await measure(browser, 1000, 4, "end");
  await measure(browser, 5000, 1, "end");
  // Comes within 1 ms of the entry-level Android phone the first version was tested on.
  await measure(browser, 1000, 6, "start", devices["Pixel 7"]);
  await browser.close();
  if (budgeted > 16) {
    console.error("TOO SLOW: the budget is 16 ms for 95% of keys at 1,000 blocks");
    process.exitCode = 1;
  }
} finally {
  server.kill();
}
