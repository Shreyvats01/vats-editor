export interface Check {
  title: string;
  /** What to do, one step per line. */
  steps: string[];
  expected: string;
  page?: "empty" | "text" | "long";
}

/** Things a simulated keyboard cannot tell us. */
export const checks: Check[] = [
  {
    title: "Autocorrect",
    steps: ["Type “teh quick brwon fox” without fixing anything yourself."],
    expected: "Every word appears once, in order, and corrections replace the word instead of adding to it.",
    page: "empty",
  },
  {
    title: "Suggestions and swiping",
    steps: ["Pick three words from the suggestions above the keyboard.", "Swipe a word, if your keyboard can."],
    expected: "The words appear with one space between them.",
  },
  {
    title: "New lines and deleting",
    page: "empty",
    steps: [
      "Type five one-letter lines as fast as you can: a, Enter, b, Enter, and so on.",
      "Hold Backspace until the cursor is back on the first line.",
    ],
    expected: "Every letter lands on its own line. Then the lines join again and the keyboard stays open.",
  },
  {
    title: "Bold on a selection",
    steps: ["Double-tap a word to select it.", "Tap Bold, then tap it again."],
    expected: "The word turns bold and back, and stays selected.",
    page: "text",
  },
  {
    title: "Bold while typing",
    steps: ["Tap at the end of the text.", "Tap Bold, type a word, tap Bold again and type another."],
    expected: "Only the first new word is bold.",
  },
  {
    title: "Headings",
    steps: ["Tap in a paragraph and tap Heading.", "On a new line, type # and a space, then a word."],
    expected: "Both lines turn into headings and the cursor stays where it was.",
  },
  {
    title: "Undo and redo",
    steps: ["Type a few words and pause.", "Tap Undo until your words are gone, then tap Redo."],
    expected: "Each tap takes back what you typed between two pauses, and Redo returns it.",
  },
  {
    title: "Emoji and other languages",
    steps: [
      "Add an emoji from the keyboard and delete it with one Backspace.",
      "Type a few words in another language, if you have one set up.",
    ],
    expected: "One Backspace removes the whole emoji, and no letters go missing.",
  },
  {
    title: "Dictation and pasting",
    steps: [
      "Tap the microphone on the keyboard and say a sentence.",
      "Copy some text from another app and paste it here.",
    ],
    expected: "Both arrive once and in the right place.",
  },
  {
    title: "A long page",
    steps: ["This page now has 1,000 blocks. Tap in the first paragraph and type for ten seconds."],
    expected: "Letters keep up with your fingers.",
    page: "long",
  },
];
