# @vats-editor/engine

The Rust document engine of Vats Editor and its link to the page. Private for now, and not published. [ADR-006](../../docs/decisions/ADR-006-rust-document-engine.md) explains the approach, and [ADR-007](../../docs/decisions/ADR-007-markdown-and-html-conversion.md) the conversion of Markdown and HTML.

```text
crates/vats-core          document, commands, undo and search, in Rust
crates/vats-convert       Markdown and HTML, both ways
crates/vats-wasm          browser bindings of the engine
crates/vats-convert-wasm  browser bindings of the converter, a file of its own
packages/engine/src       Editor, and LinkedEditor, which keeps the page and the engine in step
packages/engine/lab       a small editor to test with, on desktop and on phones
packages/engine/test      comparison with ProseMirror, round trips, and browser tests
```

## Usage

```ts
import { Editor, documentSchema } from "@vats-editor/engine";

const editor = new Editor(document.querySelector("#editor"), {
  content: savedDocument, // of this version or of version 1
  wasm: new URL("vats_wasm_bg.wasm", document.baseURI),
  converter: () => new URL("vats_convert_wasm_bg.wasm", document.baseURI),
  onChange: (state) => save(state.doc.toJSON()),
});

editor.turnInto(documentSchema.nodes.heading, { level: 2 });
editor.search.find("word", { wholeWord: true });
await editor.export("markdown");
await editor.import("# New page", "markdown");
```

Save the document from `state.doc.toJSON()`. Markdown and HTML are for other programs, and leave out block ids.

## Setup

You need Rust, which reads its version from `rust-toolchain.toml`, and the matching bindings tool:

```bash
cargo install wasm-bindgen-cli --version 0.2.131 --locked
pnpm --filter @vats-editor/engine build:wasm
```

## Commands

Run these with `pnpm --filter @vats-editor/engine <command>`:

| Command | What it does |
|---|---|
| `build:wasm` | Compiles the engine. Everything below needs this first. |
| `test:compare` | Compares the engine with the original ProseMirror packages, and sends random documents through Markdown and HTML. `EDITS=100000` and `SEEDS=10000` run longer. `SEED=12` repeats one failed comparison, and `FIRST=12 SEEDS=1` one failed round trip. |
| `test:browser` | Types in real browsers. `BROWSERS=chromium,phone` limits it to those. |
| `size` | Checks the download budgets. |
| `speed` | Measures typing in long documents. |
| `build:lab` | Builds the lab. `lab/dist/phone.html` is a single file that guides you through the checks on a phone. |

`cargo test` runs the tests of the engine on its own.

## Fuzzing

The readers of Markdown and HTML have to cope with any input. `cargo test` tries 2,000 random and damaged files. To try more, or to repeat a failed one:

```bash
RUNS=100000 cargo test -p vats-convert --release --test fuzz
FIRST=99 RUNS=1 cargo test -p vats-convert --test fuzz
```

A guided fuzzer searches for input that reaches new code. It needs `cargo install cargo-fuzz` and the nightly compiler:

```bash
cd crates/vats-convert
cargo +nightly fuzz run html -- -max_total_time=60
```

The targets are `html`, `markdown` and `document`. CI runs them for a minute on each change and for longer every night.
