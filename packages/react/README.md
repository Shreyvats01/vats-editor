# @vats-editor/react

The interface of Vats Editor 2: the page, its menus and toolbars, as one React component. Private for now, and not published. [ADR-008](../../docs/decisions/ADR-008-interface-of-version-2.md) explains the approach. To try it, run the [demo](../../apps/editor/README.md).

## Usage

```tsx
import { VatsEditor, useAutosave } from "@vats-editor/react";
import "@vats-editor/react/styles.css";
import "katex/dist/katex.min.css"; // for equations

const assets = { engine: "/vats_wasm_bg.wasm", converter: "/vats_convert_wasm_bg.wasm" };

const Page = ({ saved }) => {
  const { autosave, state } = useAutosave((content) => sendToServer(content));
  return (
    <>
      <p role="status">{state}</p>
      <VatsEditor
        assets={assets}
        content={saved}
        onChange={(editor) => autosave.changed(() => editor.view.state.doc.toJSON())}
        upload={async (file) => (await store(file)).url}
      />
    </>
  );
};
```

Copy the two compiled files from `packages/engine/wasm` to where `assets` points. The converter is only loaded once somebody puts the cursor in the page.

`content` is read when the editor appears. To show another document, give the component another `key`.

| Property | What it does |
|---|---|
| `assets` | Where the engine and the converter are. Required. |
| `content` | The saved document, of this version or of version 1. |
| `editable` | `false` shows the page without its controls. |
| `title`, `onTitleChange` | A heading above the page. It is not part of the document. |
| `onChange`, `onReady` | Called with the `Editor`. |
| `upload` | Stores an image and answers with its address. Without it, images stay inside the document. |
| `blocks` | The blocks to offer. Start from `blockChoices`. |
| `linkTo` | The address that leads to a block, for "Copy link". |
| `placeholder`, `label` | What an empty line says, and what a screen reader calls the page. |
| `children` | Your own menus. They can use `useVats` and `useEditorState`. |

`useAutosave` says `saved`, `saving` or `failed`, and only says `saved` once the last change is. After a failure it keeps the change, and `autosave.flush()` tries again.

## Styling

Set the variables of [`tokens.css`](src/styles/tokens.css) on `.vats-editor`:

```css
.vats-editor {
  --vats-accent: light-dark(#6b2fb5, #c9a2ff);
  --vats-width: 800px;
}
```

Dark colors follow the `color-scheme` of your page. `--vats-top` is the height of a fixed header, which the search bar stays below.

## Keyboard

| Keys | What they do |
|---|---|
| `/` | Insert a block |
| `Mod+/` | The menu of the block |
| `Esc`, then `Shift+↓` | Select the block, then more of them |
| `Mod+K` | Link |
| `Alt+F10` | Go to the toolbar. `Esc` leads back |
| `Mod+F`, `Mod+H` | Find, and replace. On a Mac, replace is `Mod+Alt+F` |
| `Mod+Shift+↑` or `↓` | Move the block |
| `Mod+D` | Duplicate the block |

`Mod` is Cmd on a Mac and Ctrl elsewhere.

## Files

```text
src/plugins   behavior inside the page, without React
src/views     how code, images, tasks, equations and embeds are drawn, without React
src/ui        popups, menus and buttons
src/menus     what the editor shows around the page
src/styles    variables, page, blocks and menus
```
