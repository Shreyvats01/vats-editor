# Architecture Decisions

This page summarizes the core Architecture Decision Records (ADRs) governing the technical design of Vats Editor.

---

## Architecture Overview

Vats Editor follows a modular architecture separating core editor headless logic from user-interface presentation:

```text
vats-editor/
├── packages/
│   ├── headless/      # Core headless package ('@vats-editor/core')
│   │   ├── src/components/   # React components (EditorRoot, EditorContent, EditorBubble, EditorCommand)
│   │   ├── src/extensions/   # Tiptap extensions (Mathematics, Twitter, UpdatedImage, CustomKeymap)
│   │   ├── src/plugins/      # ProseMirror plugins (UploadImagesPlugin)
│   │   └── src/utils/        # Jotai atoms, store, URL & Markdown helpers
│   ├── engine/        # Link between the page and the Rust engine (private)
│   ├── react/         # Interface of version 2: page, menus and toolbars (private)
│   └── tsconfig/      # Shared TypeScript configuration
├── crates/            # Rust document engine and its WebAssembly bindings
└── apps/
    ├── editor/        # Page to try version 2 on (private)
    └── web/           # Next.js 15 App Router demo of version 1
```

---

## ADR Summaries

### ADR-001: Tiptap 3 and ProseMirror Foundation

- **Status**: Accepted
- **Context**: Choosing a rich text engine capable of handling Notion-style block editing, custom marks, mathematical formulas, and custom extensions.
- **Decision**: Build Vats Editor on top of Tiptap 3 and the ProseMirror document model.
- **Alternatives Considered**:
  - *Slate.js*: Rejected due to frequent breaking changes, lack of built-in schema validation, and smaller ecosystem for specialized extensions.
  - *Lexical*: Rejected due to a smaller library of mature community extensions and more complex state reconciliation.
  - *BlockNote*: Rejected because it enforces a rigid UI shell rather than providing headless composability.
  - *Draft.js*: Deprecated by Facebook and unmaintained.
- **Consequences**: Provides reliable document schema enforcement, battle-tested selection handling, and access to the rich ProseMirror plugin ecosystem.

---

### ADR-002: Isolated Store and Event Architecture

- **Status**: Accepted
- **Context**: Legacy rich text wrappers relied on a single module-level store singleton. When developers rendered multiple editors on the same page, typing in one editor triggered state updates and slash command dropdowns in the other. Additionally, global keydown listeners hijacked arrow keys from outside forms.
- **Decision**: Introduce a per-instance Jotai store provided by `<EditorRoot store={...}>` and accessible via `EditorStoreContext`. Store instances and tunnel references are tracked via `WeakMap` objects keyed to the ProseMirror `Editor` instance. The slash command extension of the active editor handles its own keyboard events.
- **Alternatives Considered**:
  - *Module-level global store*: Caused cross-editor race conditions and multi-editor state bugs.
  - *Standard React Context without Jotai*: Caused excessive re-renders of the entire editor tree on every keystroke.
- **Consequences**: Multiple independent editors can safely run on the same page. Slash command menus only respond to their parent editor, and keyboard handling remains deterministic.

---

### ADR-003: Unified Image Pipeline

- **Status**: Accepted
- **Context**: Image handling required three distinct features: drag-and-drop upload from filesystem, visual loading indicators during upload, and interactive resizing handles after upload.
- **Decision**: Combine the `UpdatedImage` Tiptap node, `UploadImagesPlugin` ProseMirror decorations, and `<ImageResizer />` into a cohesive pipeline. Asynchronous file uploads render an inline placeholder node before replacing it with the final remote URL.
- **Alternatives Considered**:
  - *Base64 data URLs*: Rejected because large embedded images bloat document JSON and degrade serialization performance.
  - *Modal-only file pickers*: Rejected due to inferior user experience compared to direct drag-and-drop.
- **Consequences**: Clean separation between file upload transport logic and document state. Users receive instant visual feedback while uploading.

---

### ADR-004: Monorepo Structure and Tooling

- **Status**: Accepted
- **Context**: The project needed a build and packaging setup supporting the core npm library (`vats`), shared configurations, and a Next.js 15 demo application.
- **Decision**: Adopt `pnpm` workspaces with Turborepo for task caching, `tsup` for dual ESM/CJS bundling with full TypeScript declaration (`.d.ts`) generation, Biome for linting and formatting, and Changesets for automated SemVer releases.
- **Alternatives Considered**:
  - *Polyrepo*: Rejected because changes across package and demo required multiple pull requests and manual linking.
  - *Webpack / Rollup manual configuration*: Rejected in favor of `tsup` for faster builds and zero-config `.d.ts` generation.
  - *npm / yarn workspaces*: Rejected due to slower dependency resolution and weaker workspace isolation compared to `pnpm`.
- **Consequences**: Fast build cycles with Turborepo caching, strict typecheck gates across all workspaces, and frictionless release automation.

---

### ADR-005: Lightweight CodeBlock Syntax Highlighting and Package Consolidation

- **Status**: Accepted
- **Context**: The editor required an efficient way to style code block syntax highlighting across themes without the package management overhead of maintaining a separate static CSS package.
- **Decision**: Remove `@vats-editor/style` and adopt standard lightweight `highlight.js` stylesheets (~1 KB each) combined with adaptive CSS custom properties in `prosemirror.css` for zero-config theming and granular custom overrides.
- **Alternatives Considered**:
  - *Bundling themes in `@vats-editor/core`*: Rejected to keep the core package lightweight and tree-shakeable.
  - *Maintaining `@vats-editor/style` package*: Rejected due to redundant publishing and versioning overhead for static CSS.
- **Consequences**: Cleaner package dependency graph, zero extra package maintenance, and instant support for over 100 community `highlight.js` themes.

---

### ADR-006: Rust Document Engine Behind the ProseMirror View

- **Status**: Accepted, after typing was confirmed on a real Android phone and iPhone
- **Context**: Version 2 needs one document engine for the browser and the server. Browsers only let JavaScript touch the page, and ProseMirror already handles how keyboards and input methods differ.
- **Decision**: Keep the ProseMirror view for typing and mirror its document in a Rust engine compiled to WebAssembly. Edits go to the engine as steps, and commands and undo come back as steps. The page wins every disagreement.
- **Alternatives Considered**:
  - *Document in JavaScript, Rust for conversion only*: Kept as the fallback if typing fails on real phones.
  - *Typing in Rust as well*: Rejected because every browser and keyboard quirk would have to be solved again.
  - *C or C++*: Rejected for lack of a ProseMirror implementation, manual bindings and memory errors when opening untrusted files.
- **Consequences**: The same tested engine can run on a server. Two copies of the document exist while editing, and contributors to the engine need Rust.

---

### ADR-007: Convert Markdown and HTML in Rust

- **Status**: Accepted
- **Context**: Documents go to Markdown and HTML and back, in the browser and on a server. Word, Google Docs and Notion each write their own kind of HTML, and input from strangers must not run scripts, crash the converter or keep it busy.
- **Decision**: A separate Rust crate reads HTML with `html5ever` and Markdown with `pulldown-cmark`, and only builds blocks it knows. The Markdown writer reads each line back to check it. The page loads the converter when the editor is first used.
- **Alternatives Considered**:
  - *`comrak`*: Rejected for its size.
  - *`ammonia`*: Rejected because building only known blocks is stricter and saves a second pass.
  - *The parser of ProseMirror*: Kept as the fallback for pasting. It needs a page, so a server cannot use it.
- **Consequences**: The same result in browser and server. Each new block needs a reader and a writer in Rust.

---

### ADR-008: Interface of Version 2 on Plain Plugins, with React for the Menus

- **Status**: Accepted
- **Context**: Version 1 leaves the menus to each project, and those of its demo had most of the faults that testing found. Version 2 has to bring an interface that works with a keyboard, a screen reader and a phone, in React first and on any website later.
- **Decision**: One component, `VatsEditor`, holds the whole interface. Everything inside the page is plain TypeScript, and only the menus use React. Menus are popovers of the browser. One set of `--vats-*` variables covers light and dark. Blocks out of sight are skipped in long pages.
- **Alternatives Considered**:
  - *Unstyled parts only*: Rejected because every project would have to solve focus, placement and phones again.
  - *Radix UI*: Rejected because the text has to keep the focus while most menus are open.
  - *Menus without React*: Rejected because React projects could not replace a menu with a component of their own.
- **Consequences**: A complete editor from one component, checked with `axe` and with the tests of version 1. Browsers from before the middle of 2024 are not supported.
