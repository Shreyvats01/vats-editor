import { type ButtonHTMLAttributes, type MouseEvent, type ReactNode, forwardRef } from "react";
import { showKeys } from "../dom";

interface ToolButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  /** What the button does. Shown on hover, and read out by screen readers. */
  label: string;
  /** Its shortcut, such as `Mod-b`. */
  keys?: string;
  pressed?: boolean;
  children: ReactNode;
}

/** Leaves the focus, and with it the keyboard of a phone, where it is. */
export const keepFocus = (event: MouseEvent) => event.preventDefault();

export const ToolButton = forwardRef<HTMLButtonElement, ToolButtonProps>(
  ({ label, keys, pressed, className, children, ...rest }, ref) => (
    <button
      type="button"
      onMouseDown={keepFocus}
      {...rest}
      ref={ref}
      className={`vats-tool ${className ?? ""}`}
      aria-label={label}
      aria-pressed={pressed}
      aria-keyshortcuts={keys?.replace("Mod", "Control").replaceAll("-", "+")}
      data-tip={keys ? `${label}  ${showKeys(keys)}` : label}
    >
      {children}
    </button>
  ),
);
ToolButton.displayName = "ToolButton";
