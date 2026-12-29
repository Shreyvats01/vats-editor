---
"@vats-editor/core": patch
---

Fix bugs that lost or damaged content, and update Tiptap to 3.35 for its security fixes.

- Slash menu: the arrow keys and Enter work, and the menu stays closed inside code blocks. `handleCommandNavigation` is deprecated and does nothing, so remove it from `editorProps.handleDOMEvents`.
- Paste: links such as `dropbox.com` and `netflix.com` are no longer cut apart and turned into broken posts. Only links to a post on X are embedded.
- Images: every pasted or dropped file is uploaded, in order. Text copied from Office apps is kept instead of being replaced by a picture of it. Failed uploads no longer leave a spinner behind.
- Image resizing: handles appear when an image is selected, and resizing keeps the alt text and title.
- Toolbar: `EditorBubble` content now follows the selection.
- Code blocks: "Format" inserts plain text instead of reading the code as HTML. The built-in formatter covers JSON only, and changes nothing but whitespace. `formatJavaScript`, `formatHtml`, `formatCss` and `formatSql` are deprecated. Use the `formatCode` option for other languages.
- `EditorContent`: changing the `editable` prop now takes effect.
- New helpers for custom code block views: `canFormatCode` and `formatCodeBlock`.
