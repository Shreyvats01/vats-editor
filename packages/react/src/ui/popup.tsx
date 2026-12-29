import {
  type Placement,
  type VirtualElement,
  autoUpdate,
  computePosition,
  flip,
  offset,
  shift,
  size,
} from "@floating-ui/dom";
import { type HTMLAttributes, type ReactNode, useEffect, useLayoutEffect, useRef } from "react";

export type Anchor = Element | VirtualElement;

interface PopupProps extends HTMLAttributes<HTMLDivElement> {
  anchor: Anchor;
  placement?: Placement;
  gap?: number;
  /** Escape, or a click somewhere else. What has `data-first` gets the focus. */
  onDismiss?: (by: "escape" | "outside") => void;
  children: ReactNode;
}

const contains = (anchor: Anchor, target: Node) => anchor instanceof Element && anchor.contains(target);

/** Holds something next to its anchor, above everything else and inside the window. */
export const Popup = ({
  anchor,
  placement = "bottom-start",
  gap = 6,
  onDismiss,
  className,
  children,
  ...rest
}: PopupProps) => {
  const ref = useRef<HTMLDivElement>(null);
  const dismiss = useRef(onDismiss);
  dismiss.current = onDismiss;

  useLayoutEffect(() => {
    const popup = ref.current;
    if (!popup) return;
    // The browser's own top layer is above every other element, and is never cut off. What is in it can
    // only be focused once it is there.
    if (!popup.matches(":popover-open")) popup.showPopover?.();
    if (!popup.dataset.placed) popup.querySelector<HTMLElement>("[data-first]")?.focus({ preventScroll: true });
    const place = () => {
      if (!popup.isConnected) return;
      computePosition(anchor, popup, {
        strategy: "fixed",
        placement,
        middleware: [
          offset(gap),
          flip({ padding: 8 }),
          shift({ padding: 8 }),
          size({
            padding: 8,
            apply: ({ availableHeight }) =>
              popup.style.setProperty("--vats-room", `${Math.max(120, Math.round(availableHeight))}px`),
          }),
        ],
      }).then(({ x, y }) => {
        popup.style.translate = `${Math.round(x)}px ${Math.round(y)}px`;
        popup.dataset.placed = "true";
      });
    };
    return autoUpdate(anchor, popup, place);
  }, [anchor, placement, gap]);

  useEffect(() => {
    const outside = (event: Event) => {
      const target = event.target as Node;
      if (!ref.current?.contains(target) && !contains(anchor, target)) dismiss.current?.("outside");
    };
    document.addEventListener("pointerdown", outside, true);
    return () => document.removeEventListener("pointerdown", outside, true);
  }, [anchor]);

  return (
    <div
      {...rest}
      {...{ popover: "manual" }}
      ref={ref}
      className={`vats-popup ${className ?? ""}`}
      onKeyDown={(event) => {
        rest.onKeyDown?.(event);
        if (event.key !== "Escape" || event.defaultPrevented) return;
        event.preventDefault();
        event.stopPropagation();
        dismiss.current?.("escape");
      }}
    >
      {children}
    </div>
  );
};
