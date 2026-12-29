import { type RefObject, useEffect, useId, useMemo, useRef, useState } from "react";
import { type BlockChoice, recentIds, rememberBlock, runChoice, searchBlocks } from "../blocks";
import { useEditorState, useVats } from "../context";
import { type SlashKeys, clearSlash, closeSlash, slashState } from "../plugins/slash";
import { selectionAnchor } from "../selection";
import { keepFocus } from "../ui/button";
import { Popup } from "../ui/popup";

interface SlashMenuProps {
  choices: BlockChoice[];
  keys: RefObject<SlashKeys | null> & { current: SlashKeys | null };
}

export const SlashMenu = ({ choices, keys }: SlashMenuProps) => {
  const from = useEditorState((state) => slashState(state)?.from ?? null);
  return from === null ? null : <OpenMenu choices={choices} keys={keys} />;
};

const OpenMenu = ({ choices, keys }: SlashMenuProps) => {
  const context = useVats();
  const { view } = context;
  const query = useEditorState((state) => slashState(state)?.query ?? "");
  const from = useEditorState((state) => slashState(state)?.from ?? 0);
  const [selected, setSelected] = useState(0);
  const list = useRef<HTMLDivElement>(null);
  const id = useId();
  const [recent] = useState(recentIds);
  const anchor = useMemo(() => selectionAnchor(view, from, from + 1), [view, from]);

  const groups = useMemo(() => {
    const found = searchBlocks(choices, query);
    if (query.trim()) return found.length ? [{ name: "Matches", choices: found }] : [];
    const used = recent.flatMap((id) => choices.filter((choice) => choice.id === id));
    const names = [...new Set(choices.map(({ group }) => group))];
    return [
      ...(used.length ? [{ name: "Recent", choices: used }] : []),
      ...names.map((name) => ({ name, choices: choices.filter(({ group }) => group === name) })),
    ];
  }, [choices, query, recent]);
  const all = groups.flatMap(({ choices }) => choices);
  const current = Math.min(selected, all.length - 1);

  useEffect(() => setSelected(0), [query]);

  const choose = (choice: BlockChoice) => {
    rememberBlock(choice.id);
    clearSlash(view);
    runChoice(context, choice);
  };

  keys.current = {
    move: (by) => setSelected((current + by + all.length) % Math.max(1, all.length)),
    choose: () => {
      const choice = all[current];
      if (choice) choose(choice);
      else closeSlash(view);
      return Boolean(choice);
    },
  };

  // The cursor stays in the text, which tells screen readers what is chosen in the menu.
  useEffect(() => {
    const { dom } = view;
    dom.setAttribute("aria-controls", id);
    if (current >= 0) dom.setAttribute("aria-activedescendant", `${id}-${current}`);
    else dom.removeAttribute("aria-activedescendant");
    list.current?.querySelector("[aria-selected=true]")?.scrollIntoView({ block: "nearest" });
    return () => {
      dom.removeAttribute("aria-controls");
      dom.removeAttribute("aria-activedescendant");
    };
  }, [view, id, current]);
  useEffect(
    () => () => {
      keys.current = null;
    },
    [keys],
  );

  let index = 0;
  return (
    <Popup anchor={anchor} className="vats-slash" onMouseDown={keepFocus} onDismiss={() => closeSlash(view)}>
      <div ref={list} id={id} role="listbox" tabIndex={-1} aria-label="Blocks" data-slash-menu className="vats-scroll">
        {groups.map(({ name, choices }) => (
          <div key={name} role="group" aria-label={name}>
            <div className="vats-group" aria-hidden>
              {name}
            </div>
            {choices.map((choice) => {
              const place = index++;
              const { icon: Icon, title, typed } = choice;
              return (
                // biome-ignore lint/a11y/useKeyWithClickEvents: the keys arrive in the text, where the focus is
                <div
                  key={choice.id}
                  id={`${id}-${place}`}
                  role="option"
                  tabIndex={-1}
                  aria-selected={place === current}
                  className="vats-item"
                  onPointerMove={() => place !== current && setSelected(place)}
                  onClick={() => choose(choice)}
                >
                  <Icon aria-hidden />
                  <span>{title}</span>
                  {typed && <kbd aria-hidden>{typed}</kbd>}
                </div>
              );
            })}
          </div>
        ))}
        {!all.length && <div className="vats-nothing">No block is called “{query}”</div>}
      </div>
    </Popup>
  );
};
