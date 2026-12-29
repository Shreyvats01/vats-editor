# ADR-006: Rust Document Engine Behind the ProseMirror View

## Status
Proposed. It becomes Accepted once typing is confirmed on a real Android phone and a real iPhone.

## Date
2026-12-29

## Context
Version 2 of Vats Editor needs one document engine that runs in the browser and on a server. It has to apply edits, run commands, keep undo history and, later, convert documents and query databases. Browsers only let JavaScript touch the page, and keyboards, input methods and selections behave differently in each of them. ProseMirror has years of fixes for that part.

Before committing to a rebuild, a small version of the whole path was built and measured: typing, bold, headings and undo.

## Decision
1. The ProseMirror view stays in charge of typing. It changes the page first and reports each edit to the engine as a list of steps, in one call.
2. Commands and undo run in Rust. The engine works out the steps and the page applies them.
3. The engine (`crates/vats-core`) builds on the `prosemirror` crate, pinned to 0.5.2. Its browser bindings are in `crates/vats-wasm`.
4. The page wins every disagreement. If the engine refuses an edit or crashes, `LinkedEditor` starts a new engine from the page. The text is safe, the undo history is not.
5. Comparison tests in `packages/engine` hold the engine to the original JavaScript packages on random edits.

### Gaps in the `prosemirror` crate
The comparison tests found these differences. `vats-core` covers all of them, so the crate is used unmodified.

| Gap | What `vats-core` does |
|---|---|
| Panics when a position splits an emoji, or a slice is open further than its content | Checks every step before applying it |
| Undoing a mark does not restore the marks it replaced | Works out the inverse of mark steps itself |
| Does not know the `markSet` step | Reads it as the mark steps it contains |
| Changing block types handles line breaks in the first block only, and counts them in bytes | Has its own block type change |
| Leaves missing attributes out instead of using defaults | Fills in defaults when reading |
| Refuses JSON nested deeper than 128 levels, about 32 nested lists | Allows 1,000 levels |

### Measurements

| | Version 1 | Budget | This engine |
|---|---|---|---|
| JavaScript for a minimal editor, compressed | 386 KB | 130 KB | 67 KB |
| Rust engine, compressed | none | 350 KB | 132 KB |
| Key until painted at 1,000 blocks | typical 48 ms, worst 80 ms | 95% under 16 ms | 95% under 16 ms, worst 16 ms |
| The same with a CPU four times slower | typical 80 ms, worst 144 ms | none | typical 16 ms, 95% within 24 ms, worst 56 ms |
| Mismatches in about 740,000 random edits, commands and undos | not measured | 0 | 0 |

Neither JavaScript figure includes React. Version 1 was measured in its full demo, and this engine in a bare test page without menus, so both its size and its delay will grow somewhat. One key takes about 5 ms of work, of which the engine is about 1 ms. Most of the rest is the browser itself, handling a long page.

## Alternatives Considered

### Alternative 1: Keep the document in JavaScript and use Rust for conversion only
- Pros: Less code between the keyboard and the document. No second copy to keep in step.
- Cons: The server needs a JavaScript runtime, and undo and commands exist twice once a server edits documents.
- Reason for Rejection: The measurements show no cost that would justify it. It remains the fallback if typing fails on real phones.

### Alternative 2: Handle typing in Rust as well
- Pros: A single document.
- Cons: Every browser and keyboard quirk that ProseMirror already handles would have to be solved again.
- Reason for Rejection: The largest risk for the least benefit.

### Alternative 3: C or C++
- Pros: Mature compilers for WebAssembly.
- Cons: No ProseMirror implementation to build on, manual bindings, and memory errors when opening untrusted files.
- Reason for Rejection: Rust offers all three.

## Consequences
- Positive impact: One tested engine for browser and server. Editors accept typing before the engine has loaded.
- Negative impact & trade-offs: Contributors to the engine need Rust. Users of the package do not. Two copies of the document exist while editing.
- Follow-up work:
  - A simulated iPhone puts keys on the old line when they follow Enter within 200 ms. Plain ProseMirror does the same, so this needs a check on a real iPhone.
  - Edits that plugins append to an undo have to join that undo in the history.
  - Work per edit grows with the length of the document. Sharing unchanged blocks between versions would remove that.
  - The licences of all bundled crates have to ship with the first release. The `prosemirror` crate is under the MIT License.
