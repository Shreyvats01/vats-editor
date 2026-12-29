import { useEffect, useRef, useState, useSyncExternalStore } from "react";

export type SaveState = "saved" | "saving" | "failed";

/**
 * Saves changes shortly after they are made, one save at a time. It only says "saved" when the last
 * change is, and keeps what could not be saved until it can.
 */
export class Autosave<Data> {
  state: SaveState = "saved";
  #read: (() => Data) | null = null;
  #timer: ReturnType<typeof setTimeout> | undefined;
  #running = false;
  readonly #listeners = new Set<() => void>();

  constructor(
    readonly save: (data: Data) => void | Promise<void>,
    readonly delay: number,
  ) {}

  subscribe = (listener: () => void) => {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  };

  /** Something changed. `read` answers with what to save when the time has come. */
  changed(read: () => Data) {
    this.#read = read;
    if (this.state !== "failed") this.#show("saving");
    clearTimeout(this.#timer);
    this.#timer = setTimeout(() => this.flush(), this.delay);
  }

  /** Forgets changes that were not saved yet. */
  discard() {
    clearTimeout(this.#timer);
    this.#read = null;
    if (!this.#running) this.#show("saved");
  }

  /** Saves now instead of in a moment. */
  flush() {
    clearTimeout(this.#timer);
    const read = this.#read;
    if (!read || this.#running) return;
    this.#read = null;
    const failed = (error: unknown) => {
      console.error("Saving failed", error);
      // A newer change replaces the one that failed.
      this.#read ??= read;
      this.#show("failed");
    };
    try {
      const result = this.save(read());
      if (!(result instanceof Promise)) return this.#show("saved");
      this.#running = true;
      this.#show("saving");
      result.then(
        () => {
          this.#running = false;
          if (this.#read) this.flush();
          else this.#show("saved");
        },
        (error) => {
          this.#running = false;
          failed(error);
        },
      );
    } catch (error) {
      failed(error);
    }
  }

  #show(state: SaveState) {
    if (state === this.state) return;
    this.state = state;
    for (const listener of this.#listeners) listener();
  }
}

/** Saves with `save`, which may answer with a promise. Nothing is lost when the page closes in between. */
export const useAutosave = <Data>(save: (data: Data) => void | Promise<void>, delay = 400) => {
  const latest = useRef(save);
  latest.current = save;
  const [autosave] = useState(() => new Autosave<Data>((data) => latest.current(data), delay));
  const state = useSyncExternalStore(
    autosave.subscribe,
    () => autosave.state,
    () => autosave.state,
  );
  useEffect(() => {
    const now = () => autosave.flush();
    const hidden = () => document.visibilityState === "hidden" && now();
    const leaving = (event: BeforeUnloadEvent) => {
      now();
      // The browser asks whether to leave without saving.
      if (autosave.state !== "saved") event.preventDefault();
    };
    window.addEventListener("pagehide", now);
    window.addEventListener("online", now);
    window.addEventListener("beforeunload", leaving);
    document.addEventListener("visibilitychange", hidden);
    return () => {
      now();
      window.removeEventListener("pagehide", now);
      window.removeEventListener("online", now);
      window.removeEventListener("beforeunload", leaving);
      document.removeEventListener("visibilitychange", hidden);
    };
  }, [autosave]);
  return { autosave, state };
};
