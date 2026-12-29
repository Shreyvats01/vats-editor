import { type Upload, asDataUrl } from "@vats-editor/react";

/** Sends an image to the server of this site. Where there is none, the image stays inside the page. */
export const upload: Upload = (file, { onProgress, signal }) => {
  if (typeof WASM_BASE64 !== "undefined") return asDataUrl(file, { onProgress, signal });
  return new Promise((resolve, reject) => {
    // `fetch` cannot say how much of a file has been sent.
    const request = new XMLHttpRequest();
    request.open("POST", "/api/upload");
    request.setRequestHeader("content-type", file.type || "application/octet-stream");
    // Headers only allow Latin characters, file names do not.
    request.setRequestHeader("x-vercel-filename", encodeURIComponent(file.name || "image.png"));
    request.upload.onprogress = ({ loaded, total }) => total && onProgress(loaded / total);
    request.onerror = () => reject(new Error("The server could not be reached"));
    request.onload = () => {
      if ([401, 404, 405].includes(request.status)) return resolve(asDataUrl(file, { onProgress, signal }));
      if (request.status !== 200) return reject(new Error(`The server answered ${request.status}`));
      try {
        resolve(JSON.parse(request.responseText).url);
      } catch (error) {
        reject(error);
      }
    };
    signal.addEventListener("abort", () => request.abort());
    request.send(file);
  });
};
