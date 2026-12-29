# @vats-editor/engine

The Rust document engine of Vats Editor and its link to the page. Private for now: it proves the approach in [ADR-006](../../docs/decisions/ADR-006-rust-document-engine.md) and is not published.

```text
crates/vats-core          document, commands and undo, in Rust
crates/vats-wasm          browser bindings
packages/engine/src       LinkedEditor, which keeps the page and the engine in step
packages/engine/lab       a small editor to test with, on desktop and on phones
packages/engine/test      comparison with ProseMirror, and browser tests
```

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
| `test:compare` | Compares the engine with the original ProseMirror packages. `EDITS=100000` runs longer, and `SEED=12` repeats one failure. |
| `test:browser` | Types in real browsers. `BROWSERS=chromium,phone` limits it to those. |
| `size` | Checks the download budgets. |
| `speed` | Measures typing in long documents. |
| `build:lab` | Builds the lab. `lab/dist/phone.html` is a single file that guides you through the checks on a phone. |

`cargo test` runs the tests of the engine on its own.
