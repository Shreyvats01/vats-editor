# prosemirror (Vats Editor copy)

A copy of [`prosemirror`](https://github.com/fiduswriter/prosemirror-rs) 0.5.2, under its own MIT License (see `LICENSE`).

Changes from the published version:

- `DynamicNode` shares its data between copies. The original copies every block of the document on each edit, which made typing slower the longer the document was. `DynamicNode::is_same` tells such a copy from a node that only looks alike.
- The bindings for other languages (`src/binding`), the demos and the packaging scripts are left out, because nothing here uses them.
- `tests/test_parity.rs` is left out, because the published package lacks the files it reads. The comparison tests in `packages/engine` cover the same ground.

Differences from the original JavaScript that do not concern speed are handled in `crates/vats-core`, so this copy stays easy to compare with new releases.
