import { type Lab, expect, test } from "./lab";

/** Puts an editor without the engine in place of the lab's, to tell our bugs from those of the browser. */
const usePlainProseMirror = (lab: Lab) =>
  lab.page.evaluate(() => {
    const { view } = window.lab.linked;
    const { schema, plugins } = view.state;
    const State = view.state.constructor as unknown as { create(config: object): typeof view.state };
    const View = view.constructor as new (place: Element | null, props: object) => typeof view;
    const place = document.createElement("div");
    document.querySelector("#editor")?.after(place);
    // The last plugins hold the typing keys, such as Enter, and give blocks their ids.
    const plain = new View(place, { state: State.create({ schema, plugins: plugins.slice(-4) }) });
    Object.assign(window, { plain });
    plain.focus();
  });

const typeQuickly = async (lab: Lab, pause: number) => {
  const wait = () => (pause ? lab.page.waitForTimeout(pause) : undefined);
  await lab.page.keyboard.insertText("first");
  await wait();
  await lab.press("Enter");
  await wait();
  await lab.page.keyboard.insertText("\u{1F600}");
  await wait();
  await lab.press("Backspace");
  await wait();
  await lab.page.keyboard.insertText("second");
  await lab.page.waitForTimeout(400);
  return lab.page.evaluate(() => {
    const view = "plain" in window ? (window.plain as typeof window.lab.linked.view) : window.lab.linked.view;
    // Written out, because an emoji in the message of a failed test has crashed the runner of GitHub.
    return view.state.doc.toString().replace(/\p{Extended_Pictographic}/gu, "(emoji)");
  });
};

const intended = 'doc(paragraph("first"), paragraph("second"))';

for (const pause of [0, 40, 300]) {
  test(`types like plain ProseMirror when keys are ${pause} ms apart`, async ({ lab, isMobile, browserName }) => {
    await lab.open();
    const withEngine = await typeQuickly(lab, pause);
    await usePlainProseMirror(lab);
    expect(withEngine).toBe(intended);
    // On an iPhone, Safari ignores Enter after text it has just written, and ProseMirror only steps in after
    // 200 ms. Faster text then lands on the old line. See enterOnPhones, which the plain editor goes without.
    const isIPhone = isMobile && browserName === "webkit";
    if (!isIPhone || pause > 200) expect(await typeQuickly(lab, pause)).toBe(intended);
  });
}
