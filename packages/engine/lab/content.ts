const text = (value: string, bold = false) => ({
  type: "text",
  text: value,
  ...(bold && { marks: [{ type: "bold" }] }),
});
const paragraph = (...content: object[]) => ({ type: "paragraph", content });

export const shortText = {
  type: "doc",
  content: [
    { type: "heading", attrs: { level: 1 }, content: [text("A short page")] },
    paragraph(
      text("The page you type on and the engine behind it each hold a copy of this text. "),
      text("They have to agree", true),
      text(" after every edit."),
    ),
    paragraph(text("Tap anywhere and start typing.")),
  ],
};

/** The same mix of blocks that version 1 was measured with. */
export const longText = (blocks: number) => ({
  type: "doc",
  content: Array.from({ length: blocks }, (_, i) => {
    if (i % 10 === 0) return { type: "heading", attrs: { level: 2 }, content: [text(`Section ${i}`)] };
    if (i % 25 === 3) return { type: "codeBlock", content: [text("const a = 1;\n".repeat(8))] };
    const sentence =
      "Lorem ipsum dolor sit amet consectetur adipiscing elit sed do eiusmod tempor incididunt ut labore. ";
    return paragraph(text(sentence.repeat(3)));
  }),
});
