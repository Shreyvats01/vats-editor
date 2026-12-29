import type { Editor } from "@tiptap/core";
import { NodeSelection } from "@tiptap/pm/state";
import { useCurrentEditor, useEditorState } from "@tiptap/react";
import type { FC } from "react";
import Moveable from "react-moveable";

const selectedImage = (editor: Editor | null): HTMLElement | null => {
  if (!editor || editor.isDestroyed || !editor.isEditable) return null;
  const { selection } = editor.state;
  if (!(selection instanceof NodeSelection) || selection.node.type.name !== "image") return null;
  return editor.view.nodeDOM(selection.from) as HTMLElement | null;
};

const pixels = (value: string) => {
  const size = Number.parseFloat(value);
  return Number.isNaN(size) ? null : size;
};

export const ImageResizer: FC = () => {
  const { editor } = useCurrentEditor();
  // Compared by identity, because the editor draws a new element after every resize.
  const target = useEditorState({
    editor,
    selector: ({ editor }) => selectedImage(editor),
    equalityFn: (a, b) => a === b,
  });

  if (!editor || !target) return null;

  return (
    <Moveable
      target={target}
      container={null}
      origin={false}
      /* Resize event edges */
      edge={false}
      throttleDrag={0}
      /* When resize or scale, keeps a ratio of the width, height. */
      keepRatio={true}
      /* resizable*/
      /* Only one of resizable, scalable, warpable can be used. */
      resizable={true}
      throttleResize={0}
      /* Set the direction of resizable */
      renderDirections={["w", "e"]}
      onResize={({ target, width, height, delta }) => {
        if (delta[0]) target.style.width = `${width}px`;
        if (delta[1]) target.style.height = `${height}px`;
      }}
      onResizeEnd={({ target, isDrag }) => {
        if (!isDrag) return;
        const { width, height } = target.style;
        const { attrs } = (editor.state.selection as NodeSelection).node;
        editor
          .chain()
          .updateAttributes("image", {
            width: pixels(width) ?? attrs.width,
            height: pixels(height) ?? attrs.height,
          })
          .setNodeSelection(editor.state.selection.from)
          .run();
      }}
    />
  );
};
