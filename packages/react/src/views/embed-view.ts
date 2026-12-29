import { safeUrl } from "@vats-editor/engine";
import type { Node } from "prosemirror-model";
import type { NodeView } from "prosemirror-view";
import { h, pageButton } from "../dom";
import { postOf, videoOf } from "../embeds";

/** A video or post. The other site is only contacted once the reader asks for it. */
export class EmbedView implements NodeView {
  readonly dom = h("div", { class: "vats-embed", contenteditable: "false" });
  #src: string | null = null;

  constructor(node: Node) {
    this.dom.dataset.kind = node.type.name;
    this.update(node);
  }

  update(node: Node) {
    if (node.type.name !== this.dom.dataset.kind) return false;
    if (node.attrs.id) this.dom.dataset.id = node.attrs.id;
    if (node.attrs.src !== this.#src || !this.dom.childNodes.length) {
      this.#src = node.attrs.src;
      this.#show(node);
    }
    return true;
  }

  #show(node: Node) {
    const src = String(node.attrs.src ?? "");
    const isVideo = node.type.name === "youtube";
    const video = isVideo ? videoOf(src) : null;
    const post = isVideo ? null : postOf(src);
    const href = safeUrl(src);
    const link = href
      ? h("a", { href, target: "_blank", rel: "noopener noreferrer nofollow" }, src)
      : h("span", {}, src || "No address");
    const title = isVideo ? "YouTube video" : post ? `Post by @${post.author}` : "Post on X";
    const card = h("div", { class: "vats-embed-card" }, h("strong", {}, title), link);
    if (video || post) {
      const label = video ? "Play" : "Show post";
      card.append(pageButton(label, () => this.dom.replaceChildren(this.#frame(node, title))));
    }
    this.dom.replaceChildren(card);
  }

  #frame(node: Node, title: string) {
    const video = videoOf(node.attrs.src);
    const start = node.attrs.start || video?.start || 0;
    const src = video
      ? `https://www.youtube-nocookie.com/embed/${video.id}?autoplay=1&start=${start}`
      : `https://platform.twitter.com/embed/Tweet.html?dnt=true&id=${postOf(node.attrs.src)?.id}`;
    return h("iframe", {
      src,
      title,
      allow: "autoplay; encrypted-media; picture-in-picture; fullscreen",
      sandbox: "allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox allow-presentation",
      referrerpolicy: "strict-origin-when-cross-origin",
    });
  }

  stopEvent(event: Event) {
    // Buttons and links work. Everything else selects or drags the block.
    return event.target instanceof Element && Boolean(event.target.closest("button, a, iframe"));
  }

  ignoreMutation() {
    return true;
  }
}
