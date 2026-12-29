import type { KeyboardEvent } from "react";

const focusable = "button:not(:disabled):not([hidden]), input:not(:disabled), a[href]";

/** Arrow keys move between the controls of a menu or toolbar, as Home and End do. */
export const moveFocus = (event: KeyboardEvent<HTMLElement>, { across = false, columns = 1 } = {}) => {
  const { key, target, currentTarget } = event;
  if (target instanceof HTMLInputElement && /^(Arrow(Left|Right)|Home|End)$/.test(key)) return false;
  const items = Array.from(currentTarget.querySelectorAll<HTMLElement>(focusable));
  const index = items.indexOf(document.activeElement as HTMLElement);
  const steps: Record<string, number> = across
    ? { ArrowRight: 1, ArrowLeft: -1 }
    : { ArrowDown: columns, ArrowUp: -columns, ...(columns > 1 ? { ArrowRight: 1, ArrowLeft: -1 } : {}) };
  let next: number;
  if (key === "Home") next = 0;
  else if (key === "End") next = items.length - 1;
  else if (steps[key]) next = columns > 1 ? index + steps[key] : (index + steps[key] + items.length) % items.length;
  else return false;
  event.preventDefault();
  items[next]?.focus();
  return true;
};
