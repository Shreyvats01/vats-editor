import { ChevronLeft, ChevronRight } from "lucide-react";
import { type KeyboardEvent, type ReactNode, useEffect, useRef, useState } from "react";
import { isTouch, showKeys } from "../dom";
import { moveFocus } from "./arrows";
import { keepFocus } from "./button";

export interface MenuItem {
  label: string;
  icon?: ReactNode;
  keys?: string;
  /** Set for one of several choices. */
  checked?: boolean;
  danger?: boolean;
  run?: () => void;
  /** Another page of the menu. */
  page?: ReactNode | MenuItem[];
}

interface MenuProps {
  label: string;
  items: (MenuItem | "line")[];
  /** Called after an item has run, and with Tab. */
  onDone(): void;
}

export const Menu = ({ label, items, onDone }: MenuProps) => {
  const ref = useRef<HTMLDivElement>(null);
  const [page, setPage] = useState<MenuItem | null>(null);
  const came = useRef<string | null>(null);

  useEffect(() => {
    if (page) came.current = page.label;
    if (isTouch()) return;
    const buttons = Array.from(ref.current?.querySelectorAll<HTMLElement>("[role^=menuitem], [role=radio]") ?? []);
    const back = page ? undefined : buttons.find((button) => button.dataset.label === came.current);
    const checked = buttons.find((button) => button.getAttribute("aria-checked") === "true");
    (back ?? checked ?? buttons[0])?.focus({ preventScroll: true });
  }, [page]);

  const keyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Tab") {
      event.preventDefault();
      onDone();
    } else if (page && (event.key === "Escape" || (event.key === "ArrowLeft" && Array.isArray(page.page)))) {
      event.preventDefault();
      event.stopPropagation();
      setPage(null);
    } else if (event.key === "ArrowRight" && !page) {
      const open = (event.target as HTMLElement).closest<HTMLElement>("[aria-haspopup]");
      if (open) open.click();
    } else if (
      !event.defaultPrevented &&
      !moveFocus(event) &&
      /^\S$/.test(event.key) &&
      !event.ctrlKey &&
      !event.metaKey
    ) {
      // A letter goes to the next item that starts with it.
      const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLElement>("[data-label]"));
      const from = buttons.indexOf(document.activeElement as HTMLElement) + 1;
      const match = [...buttons.slice(from), ...buttons.slice(0, from)].find((button) =>
        button.dataset.label?.toLowerCase().startsWith(event.key.toLowerCase()),
      );
      match?.focus();
    }
  };

  const back = page && (
    <button type="button" className="vats-item vats-item-back" onMouseDown={keepFocus} onClick={() => setPage(null)}>
      <ChevronLeft aria-hidden />
      <span>{page.label}</span>
    </button>
  );
  const shown = page ? (Array.isArray(page.page) ? page.page : null) : items;
  return (
    <div ref={ref} onKeyDown={keyDown}>
      {back}
      {shown ? (
        <div role="menu" aria-label={page?.label ?? label}>
          {shown.map((item, index) =>
            item === "line" ? (
              // biome-ignore lint/suspicious/noArrayIndexKey: lines have no name, and stay where they are
              <hr key={index} />
            ) : (
              <button
                key={item.label}
                type="button"
                role={item.checked === undefined ? "menuitem" : "menuitemradio"}
                aria-checked={item.checked}
                aria-haspopup={item.page ? "menu" : undefined}
                tabIndex={-1}
                className={`vats-item ${item.danger ? "vats-danger" : ""}`}
                data-label={item.label}
                onClick={() => {
                  if (item.page) return setPage(item);
                  item.run?.();
                  onDone();
                }}
                onMouseDown={keepFocus}
                onPointerMove={({ pointerType, currentTarget }) =>
                  pointerType === "mouse" && currentTarget.focus({ preventScroll: true })
                }
              >
                {item.icon}
                <span>{item.label}</span>
                {item.keys && <kbd>{showKeys(item.keys)}</kbd>}
                {item.page && <ChevronRight aria-hidden className="vats-more" />}
              </button>
            ),
          )}
        </div>
      ) : (
        (page?.page as ReactNode)
      )}
    </div>
  );
};
