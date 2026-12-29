import { type EditorState, Plugin, PluginKey } from "@tiptap/pm/state";
import { insertPoint } from "@tiptap/pm/transform";
import { Decoration, DecorationSet, type EditorProps, type EditorView } from "@tiptap/pm/view";

interface PendingUpload {
  readonly id: object;
  readonly pos: number;
  readonly element: HTMLElement;
}

type UploadAction =
  | { readonly type: "add"; readonly id: object; readonly pos: number; readonly preview: Promise<string> }
  | { readonly type: "remove"; readonly id: object };

const uploadKey = new PluginKey<readonly PendingUpload[]>("upload-image");

const createPlaceholder = (preview: Promise<string>, imageClass: string) => {
  const element = document.createElement("div");
  element.setAttribute("class", "img-placeholder");
  const image = document.createElement("img");
  image.setAttribute("class", imageClass);
  image.alt = "";
  element.appendChild(image);
  preview.then(
    (src) => {
      image.src = src;
    },
    () => {
      // The preview is optional, the upload itself reports unreadable files.
    },
  );
  return element;
};

export const UploadImagesPlugin = ({ imageClass }: { imageClass: string }) =>
  new Plugin<readonly PendingUpload[]>({
    key: uploadKey,
    state: {
      init: () => [],
      apply(tr, uploads) {
        const action = tr.getMeta(uploadKey) as UploadAction | undefined;
        const finished = action?.type === "remove" ? uploads.findIndex(({ id }) => id === action.id) : -1;

        // Images pasted together share one position and can finish in any order. The ones before the
        // finished image stay in front of it, so the final order matches the order they were added in.
        const mapped = uploads.flatMap((upload, index) => {
          if (index === finished) return [];
          const { pos, deleted } = tr.mapping.mapResult(upload.pos, index < finished ? -1 : 1);
          return deleted ? [] : [{ ...upload, pos }];
        });

        if (action?.type !== "add") return mapped;
        const element = createPlaceholder(action.preview, imageClass);
        return [...mapped, { id: action.id, pos: action.pos, element }];
      },
    },
    props: {
      decorations(state) {
        const uploads = uploadKey.getState(state);
        if (!uploads?.length) return DecorationSet.empty;
        return DecorationSet.create(
          state.doc,
          uploads.map(({ pos, element }) => Decoration.widget(pos, element)),
        );
      },
    },
  });

const findUpload = (state: EditorState, id: object) => uploadKey.getState(state)?.find((upload) => upload.id === id);

const readAsDataUrl = (file: File) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });

/** The closest place for an image: beside the block at its edges, inside it when it has to be split. */
const imagePosition = (state: EditorState, pos: number) => {
  const { image } = state.schema.nodes;
  return (image && insertPoint(state.doc, pos, image)) ?? pos;
};

export interface ImageUploadOptions {
  validateFn?: (file: File) => boolean | undefined;
  /** Resolves with the URL of the uploaded image, or with an object to keep the image inside the document. */
  onUpload: (file: File) => Promise<unknown>;
}

export const createImageUpload =
  ({ validateFn, onUpload }: ImageUploadOptions): UploadFn =>
  (file, view, pos) => {
    if (validateFn && validateFn(file) === false) return;

    // A fresh object to act as the ID for this upload
    const id = {};
    const preview = readAsDataUrl(file);

    // The placeholder has to exist before the upload starts. Otherwise an upload that finishes first
    // has nothing to replace, and leaves a spinner behind.
    const add: UploadAction = { type: "add", id, pos: imagePosition(view.state, pos), preview };
    view.dispatch(view.state.tr.setMeta(uploadKey, add));

    const remove: UploadAction = { type: "remove", id };

    const insertImage = (src: string) => {
      if (view.isDestroyed) return;
      const upload = findUpload(view.state, id);
      const node = view.state.schema.nodes.image?.create({ src });
      // Without a placeholder, the content around it was deleted, so the image goes too.
      if (!upload || !node) return;
      const target = imagePosition(view.state, upload.pos);
      view.dispatch(view.state.tr.replaceWith(target, target, node).setMeta(uploadKey, remove));
    };

    const removePlaceholder = () => {
      if (!view.isDestroyed) view.dispatch(view.state.tr.setMeta(uploadKey, remove));
    };

    Promise.resolve()
      .then(() => onUpload(file))
      // Anything but a URL means there is nowhere to store the file, so keep it in the document.
      .then((result) => (typeof result === "string" ? result : preview))
      .then(insertImage)
      .catch(removePlaceholder);
  };

export type UploadFn = (file: File, view: EditorView, pos: number) => void;

/** Office apps and spreadsheets add a picture of the copied text, which must not replace the text. */
const hasText = (html: string) =>
  Boolean(html && new DOMParser().parseFromString(html, "text/html").body.textContent?.trim());

export const handleImagePaste = (view: EditorView, event: ClipboardEvent, uploadFn: UploadFn) => {
  const files = Array.from(event.clipboardData?.files ?? []);
  if (!files.length || hasText(event.clipboardData?.getData("text/html") ?? "")) return false;

  event.preventDefault();
  const pos = view.state.selection.from;
  for (const file of files) uploadFn(file, view, pos);
  return true;
};

/** What ProseMirror passes as `moved`, which differs between its versions. */
type Moved = Parameters<NonNullable<EditorProps["handleDrop"]>>[3];

export const handleImageDrop = (view: EditorView, event: DragEvent, moved: Moved, uploadFn: UploadFn) => {
  const files = Array.from(event.dataTransfer?.files ?? []);
  if (moved || !files.length) return false;

  event.preventDefault();
  const pos = view.posAtCoords({ left: event.clientX, top: event.clientY })?.pos ?? 0;
  for (const file of files) uploadFn(file, view, pos);
  return true;
};
