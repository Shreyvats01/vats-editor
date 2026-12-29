// Measures typing in a long page with every menu in place. Run it on a quiet machine, after `build:page`:
// pnpm --filter vats-editor-demo speed
import { spawn } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, devices } from "@playwright/test";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const port = "3310";
const server = spawn("node", ["scripts/build.mjs", "--serve"], {
  cwd: root,
  env: { ...process.env, DEMO_PORT: port },
});
// Styles to try out, such as SPEED_CSS=".vats-content > * { content-visibility: auto }".
const extra = process.env.SPEED_CSS ?? "";
const text = "the quick brown fox jumps over the lazy dog and keeps running through the long grass until evening";
const at = (values, share) => values[Math.floor(values.length * share)] ?? 0;

const measure = async (browser, blocks, slowdown, place, device = {}) => {
  const page = await browser.newPage(device);
  await page.goto(`http://localhost:${port}`);
  await page.waitForFunction(() => window.vats);
  if (extra) await page.addStyleTag({ content: extra });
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
      await window.vats.ready;
      const { view } = window.vats;
      const page = { type: "doc", content: Array.from({ length: blocks }, (_, i) => block(i)) };
      const { content } = view.state.schema.nodeFromJSON(page);
      view.dispatch(view.state.tr.replaceWith(0, view.state.doc.content.size, content));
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
  await page.waitForTimeout(1500);
  const session = await page.context().newCDPSession(page);
  await session.send("Performance.enable");
  await session.send("Emulation.setCPUThrottlingRate", { rate: slowdown });
  const busy = async () => {
    const { metrics } = await session.send("Performance.getMetrics");
    return (metrics.find(({ name }) => name === "TaskDuration")?.value ?? 0) * 1000;
  };
  const before = await busy();
  await page.keyboard.type(text, { delay: 60 });
  const work = ((await busy()) - before) / text.length;
  await page.waitForTimeout(500);
  const keydowns = await page.evaluate(() => window.keydowns);
  await page.close();
  // The browser only reports keys that took 16 ms or longer, so the rest count as 0.
  const painted = [...keydowns, ...Array(Math.max(0, text.length - keydowns.length)).fill(0)].sort((a, b) => a - b);
  const show = (value) => (value < 16 ? "under 16 ms" : `${value} ms`);
  console.log(`${blocks} blocks, ${slowdown}x slower CPU, cursor at the ${place}`);
  console.log(`  work per key, saving and counting included: ${work.toFixed(1)} ms on average`);
  console.log(
    `  until painted: typical ${show(at(painted, 0.5))}, 95% within ${show(at(painted, 0.95))}, worst ${show(painted.at(-1))}`,
  );
  return at(painted, 0.95);
};

try {
  await new Promise((resolve) => setTimeout(resolve, 2500));
  const browser = await chromium.launch();
  const budgeted = await measure(browser, 1000, 1, "end");
  await measure(browser, 1000, 1, "start");
  await measure(browser, 1000, 6, "start", devices["Pixel 7"]);
  await browser.close();
  // Durations are given in steps of 8 ms.
  if (budgeted > 16) {
    console.error("TOO SLOW: the budget is 16 ms for 95% of keys at 1,000 blocks");
    process.exitCode = 1;
  }
} finally {
  server.kill();
}
