import { useId, useMemo, useState, type KeyboardEvent } from 'react';
import { useT } from '@techverse/i18n';
import { useProgress } from '@techverse/learning-engine';
import { Badge, Icon, type IconName } from '@techverse/ui';
import { searchIndex, type SearchEntry } from '../search';
import { TEXT } from '../text';
import { Dialog } from './Overlays';

const ICON: Record<SearchEntry['kind'], IconName> = { domain: 'globe', building: 'layers', unit: 'book', mission: 'flag' };
const UNIT_ICON = { theory: 'book', visualization: 'eye', lab: 'flask', challenge: 'target' } as const;

interface SearchPaletteProps {
  index: readonly SearchEntry[];
  onPick: (entry: SearchEntry) => void;
  onClose: () => void;
}

/** ⌘K: find any island, building, unit or mission in either language. */
export function SearchPalette({ index, onPick, onClose }: SearchPaletteProps) {
  const t = useT();
  const listId = useId();
  const units = useProgress((state) => state.units);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const results = useMemo(() => searchIndex(index, query), [index, query]);
  const selected = Math.min(active, Math.max(0, results.length - 1));

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setActive((selected + 1) % Math.max(1, results.length));
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActive((selected - 1 + results.length) % Math.max(1, results.length));
    } else if (event.key === 'Enter') {
      const entry = results[selected];
      if (entry) onPick(entry);
    }
  };

  return (
    <Dialog title={t(TEXT.search)} onClose={onClose} top>
      <div className="border-b border-line p-3">
        <label className="flex items-center gap-2 rounded-xl border border-line bg-night-950/60 px-3 focus-within:border-fiber/60">
          <Icon name="search" size={16} className="text-ink-mute" />
          <input
            data-autofocus
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setActive(0);
            }}
            onKeyDown={onKeyDown}
            placeholder={t(TEXT.searchPlaceholder)}
            aria-label={t(TEXT.searchPlaceholder)}
            role="combobox"
            aria-expanded={results.length > 0}
            aria-controls={listId}
            aria-activedescendant={results[selected] ? `${listId}-${selected}` : undefined}
            className="h-11 w-full bg-transparent text-sm text-ink outline-none placeholder:text-ink-mute"
          />
        </label>
      </div>
      {query.trim() === '' ? (
        <p className="px-5 py-6 text-sm text-ink-mute">{t(TEXT.searchHint)}</p>
      ) : results.length === 0 ? (
        <p className="px-5 py-6 text-sm text-ink-mute">{t(TEXT.searchEmpty, { query })}</p>
      ) : (
        <ul id={listId} role="listbox" className="p-2">
          {results.map((entry, position) => {
            const icon = entry.kind === 'unit' && entry.unitKind ? UNIT_ICON[entry.unitKind] : ICON[entry.kind];
            const done = entry.kind === 'unit' && units[entry.id]?.status === 'completed';
            return (
              <li key={`${entry.kind}:${entry.id}`} id={`${listId}-${position}`} role="option" aria-selected={position === selected}>
                <button
                  type="button"
                  tabIndex={-1}
                  onMouseEnter={() => setActive(position)}
                  onClick={() => onPick(entry)}
                  className={`flex w-full items-center gap-3 rounded-xl px-3 py-2 text-left ${position === selected ? 'bg-night-700/70' : ''}`}
                >
                  <Icon name={icon} size={16} className="shrink-0 text-ink-mute" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-semibold">{t(entry.title)}</span>
                    <span className="block truncate text-xs text-ink-mute">{t(entry.context)}</span>
                  </span>
                  {done && <Icon name="check" size={14} className="text-good" />}
                  {entry.planned && <Badge tone="warn">{t(TEXT.planned)}</Badge>}
                  <Badge>{t(entry.kind === 'unit' && entry.unitKind ? TEXT.kind[entry.unitKind] : TEXT.kind[entry.kind])}</Badge>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </Dialog>
  );
}
