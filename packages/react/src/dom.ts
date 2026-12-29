type Attributes = Record<string, string | number | boolean | null | undefined>;
type Child = Node | string | null | undefined | false;

/** Creates an element. Attributes without a value are left out. */
export const h = <Tag extends keyof HTMLElementTagNameMap>(
  tag: Tag,
  attrs: Attributes = {},
  ...children: Child[]
): HTMLElementTagNameMap[Tag] => {
  const element = document.createElement(tag);
  for (const [name, value] of Object.entries(attrs)) {
    if (value !== null && value !== undefined && value !== false)
      element.setAttribute(name, value === true ? "" : String(value));
  }
  element.append(...children.filter((child): child is Node | string => Boolean(child)));
  return element;
};

/** A button inside the page. It leaves the cursor where it is. */
export const pageButton = (label: string, action: () => void, attrs: Attributes = {}) => {
  const button = h("button", { type: "button", ...attrs }, label);
  button.addEventListener("mousedown", (event) => event.preventDefault());
  button.addEventListener("click", action);
  return button;
};

export const isMac = typeof navigator !== "undefined" && /Mac|iP(hone|[oa]d)/.test(navigator.platform);

const KEY_NAMES: Record<string, [mac: string, other: string]> = {
  Mod: ["⌘", "Ctrl"],
  Shift: ["⇧", "Shift"],
  Alt: ["⌥", "Alt"],
  ArrowUp: ["↑", "↑"],
  ArrowDown: ["↓", "↓"],
  Delete: ["⌫", "Del"],
};
/** `Mod-Shift-s` as people know it: `⌘⇧S` on a Mac and `Ctrl+Shift+S` elsewhere. */
export const showKeys = (keys: string) =>
  keys
    .split("-")
    .map((key) => KEY_NAMES[key]?.[isMac ? 0 : 1] ?? key.toUpperCase())
    .join(isMac ? "" : "+");

/** Phones and tablets. Whatever takes the focus there also closes the keyboard. */
export const isTouch = () => window.matchMedia("(hover: none) and (pointer: coarse)").matches;
