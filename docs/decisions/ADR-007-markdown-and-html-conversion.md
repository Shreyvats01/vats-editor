# ADR-007: Convert Markdown and HTML in Rust

## Status
Accepted

## Date
2026-12-29

## Context
Documents have to go to Markdown and HTML and back, in the browser and on a server. Pasted pages from Word, Google Docs and Notion come as HTML that no two programs write alike. Version 1 left this to `tiptap-markdown` and to the parser of ProseMirror, which only run where there is a page, and which bring along whatever styles the source had.

Input comes from strangers, so it must not be able to run scripts, crash the converter or keep it busy for minutes.

## Decision
1. `crates/vats-convert` reads and writes both formats. Its browser bindings, `crates/vats-convert-wasm`, are a WebAssembly file of their own. The page loads it when somebody first puts the cursor in the editor.
2. HTML goes through `html5ever`, the parser of the Servo browser. A reader then builds blocks from the elements it knows. Nothing else is copied, so there is no separate step that removes scripts, styles or unsafe links.
3. Markdown goes through `pulldown-cmark` to HTML and then through the same reader. HTML inside Markdown therefore follows the same rules.
4. What Markdown has no sign for, such as underlined text, colors, image sizes and videos, is written as HTML inside the Markdown file.
5. The writer reads every line of Markdown back before it accepts it. If the result differs, it tries again with other signs, then with HTML tags, and then with every sign escaped.
6. Nesting is limited: 500 open elements while parsing, as in browsers, and 40 levels of lists and quotes in the result.
7. The page keeps the HTML path of ProseMirror for content that was copied from an editor like this one, for pasting into code, and for the case that the converter did not load.

### What each program needed

| Source | What the reader does |
|---|---|
| Word | Turns `mso-list` paragraphs into nested lists. Ignores drawn bullets, `<o:p>` and styles |
| Word on the web | Joins items that each come in a list of their own |
| Google Docs | Ignores the bold tag around everything, reads bold and italic from styles, and moves nested lists into their item |
| Notion | Reads `[ ]` in front of an item as a task |
| Visual Studio Code | Makes a code block with its language, or plain text for a single line |

### What Markdown cannot keep
The document itself, saved as JSON, stays the format to store. A trip through Markdown changes these details:

- Bold and italic no longer cover spaces at the start or end of the marked words.
- A list whose items hold several blocks becomes a list with space between its items.
- Empty paragraphs at the end of the document are dropped.
- Blocks get new ids, in both formats.

### Measurements

| | Budget | Result |
|---|---|---|
| Converter, compressed | 400 KB, loaded separately | 350 KB |
| Random documents through HTML and back | no difference | 0 in 28,000 |
| Random documents through Markdown and back | no difference beyond the list above | 0 in 84,000 |
| Random and damaged input | no crash, always a valid document | 0 failures in 240,000 inputs |
| Guided fuzzing | no crash, no difference | nothing found in 50,000 HTML files, 47,000 Markdown files and 2.1 million saved documents |
| Slowest of 50 hostile inputs of 80 to 160 KB, on a desktop | none | 0.4 seconds to read it and write it in both formats. Without the limit on nesting, reading alone took up to 7 seconds |

## Alternatives Considered

### Alternative 1: `comrak` for Markdown
- Pros: Follows GitHub most closely, and also writes Markdown.
- Cons: 155 KB compressed where `pulldown-cmark` takes 94 KB. Its writer does not check that the text reads back the same.
- Reason for Rejection: The size, for a part that has to be checked by reading it back in any case.

### Alternative 2: `ammonia` to sanitise HTML
- Pros: Widely used.
- Cons: It returns HTML, which then has to be parsed and read a second time.
- Reason for Rejection: The reader only builds what it knows, which is stricter.

### Alternative 3: The parser of ProseMirror and `prosemirror-markdown`
- Pros: No second download.
- Cons: Needs a page, so a server cannot use it. Knows nothing about how other programs write lists.
- Reason for Rejection: The same document has to convert the same way everywhere. It remains the fallback for pasting.

## Consequences
- Positive impact: One converter for browser and server, with the same result in both. Pasted pages have clean blocks.
- Negative impact & trade-offs: A second download when the editor is first used. Each new block needs a reader and a writer in Rust.
- Follow-up work:
  - Rows of tables become lines of text until Phase 4 adds table blocks.
  - Pictures inside pasted Word pages are dropped, because they point to files on the computer of the author.
