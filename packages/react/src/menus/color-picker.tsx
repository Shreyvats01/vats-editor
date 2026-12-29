import { COLORS } from "@vats-editor/engine";
import { useState } from "react";
import { useEditorState, useVats } from "../context";
import { isTouch } from "../dom";
import { activeColors, setColor } from "../selection";
import { moveFocus } from "../ui/arrows";
import { keepFocus } from "../ui/button";

const nameOf = (color: string | null) => (color ? color.charAt(0).toUpperCase() + color.slice(1) : "Default");

export const ColorPicker = ({ onDone }: { onDone(): void }) => {
  const { view } = useVats();
  const active = useEditorState(activeColors);
  const [takesFocus] = useState(() => !isTouch());
  const swatches = (kind: "text" | "highlight", label: string) => (
    <div role="radiogroup" aria-label={label} className="vats-swatches">
      <div className="vats-group" aria-hidden>
        {label}
      </div>
      {[null, ...COLORS].map((color) => (
        <button
          key={color ?? "default"}
          type="button"
          role="radio"
          aria-checked={active[kind] === color}
          aria-label={nameOf(color)}
          data-tip={nameOf(color)}
          data-first={(takesFocus && kind === "text" && !color) || undefined}
          data-kind={kind}
          data-color={color ?? "default"}
          onMouseDown={keepFocus}
          onClick={() => {
            setColor(view, kind, color);
            onDone();
          }}
        >
          {kind === "text" ? "A" : ""}
        </button>
      ))}
    </div>
  );
  return (
    <div className="vats-colors" onKeyDown={(event) => moveFocus(event, { columns: 5 })}>
      {swatches("text", "Text")}
      {swatches("highlight", "Background")}
    </div>
  );
};
