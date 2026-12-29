import { Node, mergeAttributes, nodePasteRule } from "@tiptap/core";
import { NodeViewWrapper, ReactNodeViewRenderer, type ReactNodeViewRendererOptions } from "@tiptap/react";
import { Tweet } from "react-tweet";

const POST_URL = /(?:https?:\/\/)?(?:www\.)?(?:twitter|x)\.com\/[a-zA-Z0-9_]{1,15}\/status\/\d+(?:[/?#]\S*)?/g;
export const TWITTER_REGEX = new RegExp(`^${POST_URL.source}$`);

export const isValidTwitterUrl = (url: string) => TWITTER_REGEX.test(url);

/** Finds links to posts, skipping longer addresses that end the same way, such as `netflix.com` or `my-x.com`. */
const findPosts = (text: string) =>
  [...text.matchAll(POST_URL)]
    .filter(({ index }) => index === 0 || !/[\w.@/-]/.test(text.charAt(index - 1)))
    .map((match) => ({ index: match.index, text: match[0] }));

const isWebUrl = (url?: string) => /^https?:\/\//.test(url ?? "");

const TweetComponent = ({ node }: { node: Partial<ReactNodeViewRendererOptions> }) => {
  const url = (node?.attrs as Record<string, string>)?.src;
  const tweetId = url?.match(/status\/(\d+)/)?.[1];

  // Nodes without a post still hold a link the reader needs, for example a profile.
  if (!tweetId) {
    return (
      <NodeViewWrapper>
        {isWebUrl(url) ? (
          <a href={url} target="_blank" rel="noopener noreferrer">
            {url}
          </a>
        ) : (
          url
        )}
      </NodeViewWrapper>
    );
  }

  return (
    <NodeViewWrapper>
      <div data-twitter="" data-src={url}>
        <Tweet id={tweetId} />
      </div>
    </NodeViewWrapper>
  );
};

export interface TwitterOptions {
  /**
   * Controls if the paste handler for tweets should be added.
   * @default true
   * @example false
   */
  addPasteHandler: boolean;

  // biome-ignore lint/suspicious/noExplicitAny: <explanation>
  HTMLAttributes: Record<string, any>;

  /**
   * Controls if the twitter node should be inline or not.
   * @default false
   * @example true
   */
  inline: boolean;

  /**
   * The origin of the tweet.
   * @default ''
   * @example 'https://tiptap.dev'
   */
  origin: string;
}

/**
 * The options for setting a tweet.
 */
type SetTweetOptions = { src: string };

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    twitter: {
      /**
       * Insert a tweet
       * @param options The tweet attributes
       * @example editor.commands.setTweet({ src: 'https://x.com/seanpk/status/1800145949580517852' })
       */
      setTweet: (options: SetTweetOptions) => ReturnType;
    };
  }
}

/**
 * This extension adds support for tweets.
 */
export const Twitter = Node.create<TwitterOptions>({
  name: "twitter",

  addOptions() {
    return {
      addPasteHandler: true,
      HTMLAttributes: {},
      inline: false,
      origin: "",
    };
  },

  addNodeView() {
    return ReactNodeViewRenderer(TweetComponent, { attrs: this.options.HTMLAttributes });
  },

  inline() {
    return this.options.inline;
  },

  group() {
    return this.options.inline ? "inline" : "block";
  },

  draggable: true,

  addAttributes() {
    return {
      src: {
        default: null,
        parseHTML: (element) => element.getAttribute("data-src") || element.getAttribute("src"),
        renderHTML: (attributes) => {
          if (!attributes.src) {
            return {};
          }
          return {
            "data-src": attributes.src,
          };
        },
      },
    };
  },

  parseHTML() {
    return [
      {
        tag: "div[data-twitter]",
        getAttrs: (element) => {
          const dom = element as HTMLElement;
          return {
            src: dom.getAttribute("data-src") || dom.getAttribute("src"),
          };
        },
      },
    ];
  },

  addCommands() {
    return {
      setTweet:
        (options: SetTweetOptions) =>
        ({ commands }) => {
          if (!isValidTwitterUrl(options.src)) {
            return false;
          }

          return commands.insertContent({
            type: this.name,
            attrs: { src: isWebUrl(options.src) ? options.src : `https://${options.src}` },
          });
        },
    };
  },

  addPasteRules() {
    if (!this.options.addPasteHandler) {
      return [];
    }

    return [
      nodePasteRule({
        find: findPosts,
        type: this.type,
        getAttributes: ([url]) => ({ src: isWebUrl(url) ? url : `https://${url}` }),
      }),
    ];
  },

  renderHTML({ HTMLAttributes }) {
    return ["div", mergeAttributes({ "data-twitter": "" }, HTMLAttributes)];
  },
});

