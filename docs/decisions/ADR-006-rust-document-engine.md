# ADR-006: Rust Document Engine Behind the ProseMirror View

## Status
Accepted on 2026-12-29, after typing was confirmed on a real Android phone and a real iPhone.

## Date
2026-12-29

## Context
Version 2 of Vats Editor needs one document engine that runs in the browser and on a server. It has to apply edits, run commands, keep undo history and, later, convert documents and query databases. Browsers only let JavaScript touch the page, and keyboards, input methods and selections behave differently in each of them. ProseMirror has years of fixes for that part.

Before committing to a rebuild, a small version of the whole path was built and measured: typing, bold, headings and undo.

## Decision
1. The ProseMirror view stays in charge of typing. It changes the page first and reports each edit to the engine as a list of steps, in one call.
2. Commands and undo run in Rust. The engine works out the steps and the page applies them.
3. The engine (`crates/vats-core`) builds on the `prosemirror` crate. Its browser bindings are in `crates/vats-wasm`. Since Phase 2 it uses our copy of version 0.5.2 in `vendor/prosemirror`, because the published version copies the whole document on every edit.
4. The page wins every disagreement. If the engine refuses an edit or crashes, `LinkedEditor` starts a new engine from the page. The text is safe, the undo history is not.
5. Comparison tests in `packages/engine` hold the engine to the original JavaScript packages on random edits.

### Gaps in the `prosemirror` crate
The comparison tests found these differences. `vats-core` covers all of them, so our copy of the crate only differs from the original in speed.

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

### Real phones
All ten checks passed on an entry-level Android phone (Realme, Android 13) and on an iPhone, and page and engine never disagreed. The Android phone measured the time from key to finished work:

| Page | Typical | 95% within |
|---|---|---|
| Short | 19 to 22 ms | 28 to 36 ms |
| 1,000 blocks | 52.8 ms | 81.3 ms |

This is above the 16 ms budget, which was set for a desktop computer. A simulated phone with a CPU six times slower comes within 1 ms of it, and shows three causes at 1,000 blocks:

- The engine copied every block on each edit. Copies now share unchanged blocks, which brings an edit from 0.5 ms to 0.015 ms on a desktop, whatever the length of the page. On the simulated phone, alternating runs went from 62 ms to 48 ms per key.
- The browser needs about 39 ms for a plain editable page of that length, without any editor.
- Skipping off-screen blocks with `content-visibility` saved 10 to 15%. Skipping them in sections of 50 brought the plain page from 39 ms to 15 ms, but the ProseMirror view expects all blocks in one parent element.

### After Phase 2
With ids, block commands, search and pasting added, 95% of keys at 1,000 blocks still show within 16 ms on a desktop, and the worst took 24 ms. The simulated phone still takes 48 ms. JavaScript grew to 77 KB and the engine to 157 KB. The converter of [ADR-007](ADR-007-markdown-and-html-conversion.md) loads separately.

### After Phase 3
The interface of [ADR-008](ADR-008-interface-of-version-2.md) skips off-screen blocks after all. With menus around the page it saves a quarter of the time per key, and the simulated phone takes 40 ms.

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
  - Very long pages stay above the budget on slow phones. Phase 3 decides whether to skip off-screen blocks, once the page has its final design.
  - The licences of all bundled crates have to ship with the first release. The `prosemirror` crate is under the MIT License.
