import { put } from "@vercel/blob";
import { NextResponse } from "next/server";

const MAX_BYTES = 20 * 1024 * 1024;

const ascii = (bytes: Uint8Array, start: number, end: number) => String.fromCharCode(...bytes.subarray(start, end));

/**
 * Accepted types, with a check of the first bytes because the browser only guesses the type from the
 * file name. SVG is left out on purpose: it can contain scripts.
 */
const IMAGE_TYPES: Record<string, { extension: string; matches: (bytes: Uint8Array) => boolean }> = {
  "image/png": { extension: "png", matches: (bytes) => ascii(bytes, 0, 8) === "\x89PNG\r\n\x1a\n" },
  "image/jpeg": { extension: "jpg", matches: (bytes) => ascii(bytes, 0, 3) === "\xff\xd8\xff" },
  "image/gif": { extension: "gif", matches: (bytes) => /^GIF8[79]a$/.test(ascii(bytes, 0, 6)) },
  "image/webp": {
    extension: "webp",
    matches: (bytes) => ascii(bytes, 0, 4) === "RIFF" && ascii(bytes, 8, 12) === "WEBP",
  },
  "image/avif": { extension: "avif", matches: (bytes) => /^ftypavi[fs]$/.test(ascii(bytes, 4, 12)) },
};

const refuse = (status: number, message: string) => new Response(message, { status });

/** Stops other websites from using this endpoint through a visitor's browser. */
const isSameOrigin = (req: Request) => {
  const site = req.headers.get("sec-fetch-site");
  if (site) return site === "same-origin";
  const origin = req.headers.get("origin");
  return origin !== null && URL.canParse(origin) && new URL(origin).host === req.headers.get("host");
};

/** Reads the body, giving up as soon as it is larger than allowed. */
const readBody = async (req: Request): Promise<Uint8Array | null> => {
  if (Number(req.headers.get("content-length")) > MAX_BYTES) return null;
  const chunks: Uint8Array[] = [];
  let size = 0;
  const reader = req.body?.getReader();
  for (let next = await reader?.read(); next && !next.done; next = await reader?.read()) {
    size += next.value.byteLength;
    if (size > MAX_BYTES) {
      await reader?.cancel();
      return null;
    }
    chunks.push(next.value);
  }
  return Buffer.concat(chunks);
};

/** The visitor's file name without folders, unusual characters or its extension. */
const baseName = (header: string | null) => {
  let name = header ?? "";
  try {
    name = decodeURIComponent(name);
  } catch {
    // Sent without encoding, so use it as it is.
  }
  return (
    name
      .replace(/^.*[\\/]/, "")
      .replace(/\.[^.]*$/, "")
      .replace(/[^\p{L}\p{N}_-]+/gu, "-")
      .slice(0, 80) || "image"
  );
};

/**
 * Stores an image and returns its public URL.
 *
 * These checks keep other sites and other file types out, but anyone who can open this site can upload.
 * An app with accounts should also check the visitor's session here, and limit how often they upload.
 */
export async function POST(req: Request) {
  if (!isSameOrigin(req)) return refuse(403, "Uploads are only accepted from this site.");

  const contentType = req.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() ?? "";
  const type = Object.hasOwn(IMAGE_TYPES, contentType) ? IMAGE_TYPES[contentType] : undefined;
  if (!type) return refuse(415, "Only PNG, JPEG, GIF, WebP and AVIF images are accepted.");

  const body = await readBody(req);
  if (!body) return refuse(413, "Images can be up to 20 MB.");
  if (!type.matches(body)) return refuse(415, "The file is not a valid image of the given type.");

  if (!process.env.BLOB_READ_WRITE_TOKEN) {
    return refuse(401, "Missing BLOB_READ_WRITE_TOKEN. Don't forget to add that to your .env file.");
  }

  const blob = await put(`${baseName(req.headers.get("x-vercel-filename"))}.${type.extension}`, Buffer.from(body), {
    contentType,
    access: "public",
    addRandomSuffix: true,
  });

  return NextResponse.json(blob);
}
