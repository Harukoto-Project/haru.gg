import { useEffect, useRef, useState } from 'react';
import { Icon, type IconName } from './Icon';

export type Command = {
  id: string;
  label: string;
  group: string;
  icon?: IconName;
  shortcut?: string;
  keywords?: string;
  disabled?: boolean;
  run: () => void;
};

export function matches(query: string, text: string) {
  const candidate = text.normalize('NFKC').toLowerCase();
  return query
    .normalize('NFKC')
    .toLowerCase()
    .trim()
    .split(/\s+/)
    .every((word) => {
      let start = 0;
      for (const char of word) {
        const index = candidate.indexOf(char, start);
        if (index === -1) return false;
        start = index + 1;
      }
      return true;
    });
}

export function CommandPalette({
  commands,
  close,
}: {
  commands: Command[];
  close: () => void;
}) {
  const [query, setQuery] = useState('');
  const [index, setIndex] = useState(0);
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const composing = useRef(false);
  const activeRow = useRef<HTMLDivElement>(null);
  const results = commands.filter((command) =>
    matches(
      query,
      [command.label, command.keywords ?? '', command.group].join(' '),
    ),
  );
  const enabled = results.filter((command) => !command.disabled);
  const activeIndex = Math.max(0, Math.min(index, enabled.length - 1));
  const selected = enabled[activeIndex];
  const groups = new Set(results.map(({ group }) => group));

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    input.current?.focus();
    return () => element?.close();
  }, []);

  useEffect(() => {
    activeRow.current?.scrollIntoView({ block: 'nearest' });
  }, [selected?.id]);

  function dismiss() {
    dialog.current?.close();
    close();
  }

  function execute(command: Command | undefined) {
    if (!command || command.disabled) return;
    dismiss();
    command.run();
  }

  return (
    <dialog
      ref={dialog}
      className="palette"
      aria-modal="true"
      aria-label="コマンドパレット"
      onCancel={(event) => {
        event.preventDefault();
        if (!input.current?.matches(':focus') || !composing.current) dismiss();
      }}
      onClick={(event) => {
        if (event.target === dialog.current) dismiss();
      }}
      onKeyDown={(event) => {
        if (
          (event.ctrlKey || event.metaKey) &&
          !event.altKey &&
          !event.shiftKey &&
          event.key.toLowerCase() === 'k' &&
          !event.repeat &&
          !event.nativeEvent.isComposing
        ) {
          event.preventDefault();
          dismiss();
        }
      }}
    >
      <div className="palette-body">
        <div className="palette-input">
          <Icon name="search" />
          <input
            ref={input}
            role="combobox"
            name="command"
            autoComplete="off"
            spellCheck={false}
            aria-label="コマンドを検索"
            aria-expanded="true"
            aria-controls="commands"
            aria-autocomplete="list"
            aria-activedescendant={selected && `command-${selected.id}`}
            placeholder="コマンドを検索…"
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setIndex(0);
            }}
            onCompositionStart={() => {
              composing.current = true;
            }}
            onCompositionEnd={() => {
              composing.current = false;
            }}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing || composing.current) return;
              if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                event.preventDefault();
                const offset = event.key === 'ArrowDown' ? 1 : -1;
                setIndex(
                  Math.max(
                    0,
                    Math.min(activeIndex + offset, enabled.length - 1),
                  ),
                );
              }
              if (event.key === 'Enter') {
                event.preventDefault();
                execute(selected);
              }
            }}
          />
          <button
            type="button"
            className="icon-button"
            title="閉じる (Esc)"
            aria-label="パレットを閉じる"
            onClick={dismiss}
          >
            <Icon name="close" />
          </button>
        </div>
        <div
          role="listbox"
          id="commands"
          aria-label="検索結果"
          className="palette-list"
        >
          {[...groups].map((group) => (
            <div role="group" key={group} aria-label={group}>
              <div className="palette-group" aria-hidden="true">
                {group}
              </div>
              {results
                .filter((command) => command.group === group)
                .map((command) => {
                  const active = command.id === selected?.id;
                  return (
                    <div
                      role="option"
                      id={`command-${command.id}`}
                      key={command.id}
                      ref={active ? activeRow : undefined}
                      aria-selected={active}
                      aria-disabled={command.disabled}
                      onMouseDown={(event) => event.preventDefault()}
                      onClick={() => execute(command)}
                      className="palette-row"
                    >
                      {command.icon && <Icon name={command.icon} />}
                      <span>{command.label}</span>
                      {command.shortcut && <kbd>{command.shortcut}</kbd>}
                    </div>
                  );
                })}
            </div>
          ))}
        </div>
        {results.length === 0 && (
          <p role="status" className="empty-row">
            一致するコマンドがありません。
          </p>
        )}
        <div className="palette-footer">
          <span>
            <kbd>↑ ↓</kbd> 移動
          </span>
          <span>
            <kbd>Enter</kbd> 実行
          </span>
          <span>
            <kbd>Esc</kbd> 閉じる
          </span>
        </div>
      </div>
    </dialog>
  );
}
