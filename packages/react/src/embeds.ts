import { documentSchema } from "@vats-editor/engine";
import type { Node } from "prosemirror-model";

const { nodes } = documentSchema;

const urlOf = (address: string) => {
  try {
    return new URL(/^[a-z]+:\/\//i.test(address) ? address : `https://${address}`);
  } catch {
    return null;
  }
};
const hostOf = ({ hostname }: URL) => hostname.replace(/^(www|m|mobile)\./, "").toLowerCase();

export interface Video {
  id: string;
  start: number;
}
export const videoOf = (address: string | null): Video | null => {
  const url = urlOf(address ?? "");
  if (!url) return null;
  const host = hostOf(url);
  const parts = url.pathname.split("/").filter(Boolean);
  let id: string | null | undefined = null;
  if (host === "youtu.be") id = parts[0];
  else if (/^(music\.)?youtube(-nocookie)?\.com$/.test(host)) {
    id =
      parts[0] === "watch"
        ? url.searchParams.get("v")
        : /^(embed|shorts|live|v)$/.test(parts[0] ?? "")
          ? parts[1]
          : null;
  }
  if (!id || !/^[\w-]{6,20}$/.test(id)) return null;
  const time = url.searchParams.get("t") ?? url.searchParams.get("start") ?? "";
  const [, hours, minutes, seconds] = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s?)?$/.exec(time) ?? [];
  return { id, start: Number(hours ?? 0) * 3600 + Number(minutes ?? 0) * 60 + Number(seconds ?? 0) };
};

export interface Post {
  id: string;
  author: string;
}
export const postOf = (address: string | null): Post | null => {
  const url = urlOf(address ?? "");
  if (!url || !/^(x|twitter)\.com$/.test(hostOf(url))) return null;
  const [author = "", status, id = ""] = url.pathname.split("/").filter(Boolean);
  return status === "status" && /^\d+$/.test(id) ? { id, author } : null;
};

/** The block that shows what is at this address, if there is one for it. */
export const embedFor = (address: string): Node | null => {
  const video = videoOf(address);
  if (video) return nodes.youtube.create({ src: address, start: video.start });
  return postOf(address) ? nodes.twitter.create({ src: address }) : null;
};
