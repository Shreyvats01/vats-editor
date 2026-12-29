import { alone } from "@vats-editor/engine";
import { Captions, ExternalLink, Replace, TextAlignCenter, TextAlignEnd, TextAlignStart, Trash2 } from "lucide-react";
import { NodeSelection } from "prosemirror-state";
import { useLayoutEffect, useState } from "react";
import { useEditorState, useVats } from "../context";
import { chooseImages } from "../plugins/uploads";
import { selectedImage } from "../selection";
import { moveFocus } from "../ui/arrows";
import { ToolButton } from "../ui/button";
import { Popup } from "../ui/popup";
import { imageViewOf } from "../views/image-view";

const ALIGNMENTS = [
  { value: "left", label: "Align left", icon: TextAlignStart },
  { value: "center", label: "Center", icon: TextAlignCenter },
  { value: "right", label: "Align right", icon: TextAlignEnd },
];

/** What can be done with the selected image. */
export const ImageBar = () => {
  const context = useVats();
  const { view, uploads, editor } = context;
  const pos = useEditorState((state) => selectedImage(state)?.pos ?? null);
  const node = useEditorState((state) => selectedImage(state)?.node ?? null);
  const isBusy = useEditorState((_, { overlay }) => Boolean(overlay));
  const [anchor, setAnchor] = useState<Element | null>(null);
  useLayoutEffect(() => {
    const dom = pos === null ? null : (view.nodeDOM(pos) as HTMLElement | null);
    setAnchor(dom?.querySelector(".vats-image-frame") ?? null);
  }, [view, pos, node]);
  if (pos === null || !node || !anchor || isBusy) return null;

  const set = (name: string, value: unknown) => {
    const { tr } = view.state;
    tr.setNodeAttribute(pos, name, value);
    view.dispatch(alone(tr.setSelection(NodeSelection.create(tr.doc, pos))));
  };
  const { src, align, alt } = node.attrs;
  const replace = () =>
    chooseImages(([file]) => {
      if (!file) return;
      view.dispatch(alone(view.state.tr.delete(pos, pos + node.nodeSize)));
      uploads.add([file], Math.min(pos, view.state.doc.content.size));
    }, false);

  return (
    <Popup
      anchor={anchor}
      placement="top"
      className="vats-toolbar"
      role="toolbar"
      aria-label="Image"
      onKeyDown={(event) => moveFocus(event, { across: true })}
    >
      {ALIGNMENTS.map(({ value, label, icon: Icon }) => (
        <ToolButton
          key={value}
          label={label}
          pressed={(align ?? "left") === value}
          onClick={() => set("align", value === "left" ? null : value)}
        >
          <Icon aria-hidden />
        </ToolButton>
      ))}
      <ToolButton label="Caption" onClick={() => imageViewOf(view.nodeDOM(pos))?.editCaption()}>
        <Captions aria-hidden />
      </ToolButton>
      <ToolButton
        label={alt ? "Edit alt text" : "Add alt text"}
        className="vats-word"
        onClick={() => context.open({ kind: "alt", pos })}
      >
        ALT
      </ToolButton>
      <ToolButton label="Replace" onClick={replace}>
        <Replace aria-hidden />
      </ToolButton>
      {/^https?:/.test(src ?? "") && (
        <ToolButton label="Open original" onClick={() => window.open(src, "_blank", "noopener,noreferrer")}>
          <ExternalLink aria-hidden />
        </ToolButton>
      )}
      <ToolButton label="Delete" keys="Delete" onClick={() => editor.editBlocks("delete")}>
        <Trash2 aria-hidden />
      </ToolButton>
    </Popup>
  );
};
