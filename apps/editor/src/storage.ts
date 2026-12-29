import { samplePage } from "./sample";

export interface Page {
  title: string;
  content: unknown;
}

const KEY = "vats-page";
/** Version 1 kept its document under these names, without a title. */
const OLDER_KEYS = ["vats-content", "novel-content"];

const read = (key: string): unknown => {
  try {
    return JSON.parse(localStorage.getItem(key) ?? "null");
  } catch {
    return null;
  }
};

export const loadPage = (): Page => {
  const saved = read(KEY) as Page | null;
  if (saved?.content) return saved;
  const older = OLDER_KEYS.map(read).find(Boolean);
  return older ? { title: "", content: older } : samplePage;
};

/** Throws if the browser refuses, which it does when its storage is full or turned off. */
export const savePage = (page: Page) => localStorage.setItem(KEY, JSON.stringify(page));

export const forgetPage = () => {
  try {
    for (const key of [KEY, ...OLDER_KEYS]) localStorage.removeItem(key);
  } catch {
    // Storage is turned off, so nothing was saved either.
  }
};
