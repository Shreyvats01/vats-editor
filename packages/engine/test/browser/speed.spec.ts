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
    // The last plugin holds the standard keys: Enter, Backspace and so on.
    const plain = new View(place, { state: State.create({ schema, plugins: plugins.slice(-1) }) });
    Object.assign(window, { plain });
    plain.focus();
  });

const typeQuickly = async (lab: Lab, pause: number) => {
  const wait = () => (pause ? lab.page.waitForTimeout(pause) : undefined);
  await lab.page.keyboard.insertText("first");
  await wait();
  await lab.press("Enter");
  await wait();
  await lab.page.keyboard.insertText("😀");
  await wait();
  await lab.press("Backspace");
  await wait();
  await lab.page.keyboard.insertText("second");
  // iPhones may handle Enter up to 200 ms later.
  await lab.page.waitForTimeout(400);
  return lab.page.evaluate(() => {
    const view = "plain" in window ? (window.plain as typeof window.lab.linked.view) : window.lab.linked.view;
    return view.state.doc.toString();
  });
};

for (const pause of [0, 40, 120, 250]) {
  test(`loses no line when keys are ${pause} ms apart`, async ({ lab }) => {
    await lab.open();
    const withEngine = await typeQuickly(lab, pause);
    await usePlainProseMirror(lab);
    const plain = await typeQuickly(lab, pause);
    console.log(`${test.info().project.name}, ${pause} ms: engine ${withEngine} | plain ${plain}`);
    if (pause) expect(withEngine).toBe('doc(paragraph("first"), paragraph("second"))');
  });
}
