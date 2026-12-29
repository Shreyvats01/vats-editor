# ADR-008: Build the Interface of Version 2 on Plain Plugins, with React for the Menus

## Status
Accepted

## Date
2026-12-29

## Context
Version 1 leaves the menus to each project: it offers unstyled parts, and the demo holds the menus that people actually see. Those menus had most of the faults that testing found, such as arrow keys that did nothing, a toolbar that covered the words, and a page that never said when saving failed.

Version 2 has to bring its interface along, work in React first and on any website later, and stay usable with a keyboard, a screen reader and a phone.

## Decision
1. `packages/react` holds the whole interface behind one component, `VatsEditor`. It is private until version 2 is released.
2. Everything inside the page is plain TypeScript: plugins for typing, uploads and links, and node views for code, images, tasks, equations and embeds. Only the menus around the page use React. The element for other websites, planned for Phase 5, can reuse the first part as it is.
3. Menus read from the editor through `useEditorState`, which draws again only when the answer changes. Nothing draws after every key.
4. Menus are popovers of the browser, placed with `@floating-ui/dom`. They are above everything else on the page without a `z-index`, and no parent can cut them off.
5. One set of variables, `--vats-*`, holds every color and size. `light-dark()` gives each color its dark value, so the editor follows the `color-scheme` of the page. Text and background colors are saved by name, such as `blue`, and not as a value of one theme.
6. On touch screens the tools sit above the keyboard. Menus there never take the focus, because that would close the keyboard.
7. Buttons undo on their own. An edit made by a button or menu is never joined with the typing around it.
8. The page is a list of blocks without a frame. The title is not part of the document, so the document stays the same in every place it is shown.
9. In pages of more than 100 blocks, the browser skips those out of sight (`content-visibility`). This only applies where it also supports `overflow-clip-margin`, because the mark around a selected block would be cut off otherwise.

Version 2 is tried on a page of its own, `apps/editor`, so the website keeps running version 1 and needs no Rust to build.

### How it is checked
- The 44 browser tests that version 1 is held to also run against version 2, on a desktop and at the size of a phone.
- 76 more tests cover the menus, links, images, saving and reading on a desktop, and 52 at the size of a phone.
- `axe` checks the page and every menu, in light and dark colors, with no exceptions to its rules.
- After every test, the page and the engine have to hold the same document.

### Measurements

| | Budget | Result |
|---|---|---|
| JavaScript of the page, with React and every menu, compressed | 200 KB | 161 KB |
| Styles, compressed | 20 KB | 10 KB |
| Languages and equations, loaded when first needed | 160 KB | 126 KB |
| Time until a key shows, 1,000 blocks, on a desktop | 16 ms for 95% of keys | under 16 ms |
| The same on a simulated slow phone | none | typically 40 ms, 95% within 80 ms |

The simulated phone took 64 ms before menus stopped drawing after every key and before blocks out of sight were skipped. The engine alone took 48 ms in Phase 2.

## Alternatives Considered

### Alternative 1: Keep offering unstyled parts only
- Pros: Every project looks the way it wants.
- Cons: Every project has to solve the same problems of focus, placement and phones again, as the demo of version 1 did.
- Reason for Rejection: The variables cover colors and sizes. Phase 5 adds the menus as code to copy for those who want to change more.

### Alternative 2: Radix UI for the menus, as in the demo of version 1
- Pros: Mature, accessible menus.
- Cons: They take the focus and hand it back at times of their own, which moves the cursor and closes the keyboard of a phone. They are larger, and only work in React.
- Reason for Rejection: In an editor the text has to keep the focus while most menus are open.

### Alternative 3: Menus without React
- Pros: One interface for every website.
- Cons: Projects that use React could not replace a menu with a component of their own.
- Reason for Rejection: React is the first target. The parts inside the page already work without it.

## Consequences
- Positive impact: One component gives a complete editor. The same tests hold both versions to the same behavior.
- Negative impact & trade-offs: The interface needs `light-dark()` and popovers, so browsers from before the middle of 2024 are not supported. Safari does not skip blocks out of sight, so long pages gain less there. The menus are tied to React until Phase 5.
