import { type BlockSelection, documentSchema } from "@vats-editor/engine";
import { ArrowDown, ArrowUp, CopyPlus, Link, Palette, Repeat2, Trash2 } from "lucide-react";
import { type BlockChoice, runChoice } from "../blocks";
import { useEditorState, useVats } from "../context";
import { blockKinds } from "../selection";
import { Menu, type MenuItem } from "../ui/menu";
import { type Anchor, Popup } from "../ui/popup";
import { ColorPicker } from "./color-picker";

const { nodes } = documentSchema;

export const turnIntoItems = (choices: BlockChoice[], kinds: string[], run: (choice: BlockChoice) => void) =>
  choices
    .filter(({ turnInto }) => turnInto)
    .map(
      (choice): MenuItem => ({
        label: choice.title,
        icon: <choice.icon aria-hidden />,
        keys: choice.keys,
        checked: kinds.length === 1 && kinds[0] === choice.kind,
        run: () => run(choice),
      }),
    );

interface BlockMenuProps {
  anchor: Anchor;
  choices: BlockChoice[];
  /** The address that leads to a block. */
  linkTo(id: string): string;
  notify(message: string): void;
}

/** What can be done with whole blocks. */
export const BlockMenu = ({ anchor, choices, linkTo, notify }: BlockMenuProps) => {
  const context = useVats();
  const { editor, view } = context;
  const kinds = useEditorState(blockKinds);
  const hasText = useEditorState(({ doc, selection }) => doc.textBetween(selection.from, selection.to).length > 0);
  const isMedia = kinds.every((kind) => ["image", "youtube", "twitter", "horizontalRule"].includes(kind));

  const copyLink = async () => {
    const block = (view.state.selection as BlockSelection).$from.nodeAfter;
    const id: string | null = block?.attrs.id;
    if (!id) return;
    try {
      await navigator.clipboard.writeText(linkTo(id));
      notify("Link copied");
    } catch {
      notify("The browser did not allow copying");
    }
  };

  const items: (MenuItem | "line")[] = [
    ...(isMedia
      ? []
      : [
          {
            label: "Turn into",
            icon: <Repeat2 aria-hidden />,
            page: turnIntoItems(choices, kinds, (choice) => runChoice(context, choice)),
          },
        ]),
    ...(hasText && !kinds.every((kind) => kind === nodes.codeBlock.name)
      ? [{ label: "Color", icon: <Palette aria-hidden />, page: <ColorPicker onDone={() => context.close()} /> }]
      : []),
    ...(isMedia ? [] : ["line" as const]),
    { label: "Duplicate", icon: <CopyPlus aria-hidden />, keys: "Mod-d", run: () => editor.editBlocks("duplicate") },
    { label: "Copy link", icon: <Link aria-hidden />, run: copyLink },
    {
      label: "Move up",
      icon: <ArrowUp aria-hidden />,
      keys: "Mod-Shift-ArrowUp",
      run: () => editor.editBlocks("moveUp"),
    },
    {
      label: "Move down",
      icon: <ArrowDown aria-hidden />,
      keys: "Mod-Shift-ArrowDown",
      run: () => editor.editBlocks("moveDown"),
    },
    "line",
    {
      label: "Delete",
      icon: <Trash2 aria-hidden />,
      keys: "Delete",
      danger: true,
      run: () => editor.editBlocks("delete"),
    },
  ];
  return (
    <Popup
      anchor={anchor}
      placement="bottom-start"
      className="vats-menu"
      onDismiss={(by) => context.close({ focus: by === "escape" })}
    >
      <Menu label="Block" items={items} onDone={() => context.close()} />
    </Popup>
  );
};
