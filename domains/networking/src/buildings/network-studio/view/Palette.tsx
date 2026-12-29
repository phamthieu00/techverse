import { useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { useT } from '@techverse/i18n';
import { IconButton } from '@techverse/ui';
import { CATALOG, MODEL_IDS, type ModelId } from '../model/catalog';
import type { Point } from '../model/edits';
import { ArtIcon } from './Art';
import { GROUPS, TEXT, TILE } from './text';

/** At one time. There is no limit on how many there may be in the end. */
export const MOST = 50;

interface PaletteProps {
  /** `at` is a point of the window, when they were dropped somewhere. */
  onAdd(model: ModelId, amount: number, at: Point | null): void;
}

/** Everything that can be added, in one row right above the board, so that a device never has to be dragged from out of sight. */
export function Palette({ onAdd }: PaletteProps) {
  const t = useT();
  const [typed, setTyped] = useState('1');
  const [ghost, setGhost] = useState<({ model: ModelId } & Point) | null>(null);
  /** Which one the Tab key goes to. */
  const [stop, setStop] = useState<ModelId>(MODEL_IDS[0]);
  const press = useRef<{ model: ModelId; from: Point; moved: boolean } | null>(null);
  const amount = Math.min(MOST, Math.max(1, Math.floor(Number(typed)) || 1));

  const down = (event: PointerEvent<HTMLButtonElement>, model: ModelId) => {
    // A finger that slides over the list wants to scroll. Fingers tap.
    press.current = event.button === 0 && event.pointerType !== 'touch' ? { model, from: { x: event.clientX, y: event.clientY }, moved: false } : null;
    // Right away: a tile is small, and a quick hand has left it before the first move is reported.
    if (press.current) event.currentTarget.setPointerCapture?.(event.pointerId);
  };
  const move = (event: PointerEvent<HTMLButtonElement>) => {
    const now = press.current;
    if (!now) return;
    if (!now.moved && Math.hypot(event.clientX - now.from.x, event.clientY - now.from.y) < 6) return;
    now.moved = true;
    setGhost({ model: now.model, x: event.clientX, y: event.clientY });
  };
  const up = (event: PointerEvent<HTMLButtonElement>) => {
    setGhost(null);
    if (!press.current?.moved) return;
    onAdd(press.current.model, amount, { x: event.clientX, y: event.clientY });
    // Not every browser reports the end of a drag as a click. Where it does not, the next real one has to count.
    setTimeout(() => {
      press.current = null;
    });
  };
  const cancel = () => {
    setGhost(null);
    press.current = null;
  };
  const click = (model: ModelId) => {
    // The end of a drag is not a click, even when it is reported as one.
    if (!press.current?.moved) onAdd(model, amount, null);
    press.current = null;
  };

  /** The whole row is one stop for the Tab key, so that the board behind it stays near. The arrow keys go along it. */
  const along = (event: KeyboardEvent<HTMLDivElement>) => {
    const tiles = [...event.currentTarget.querySelectorAll('button')];
    const now = tiles.indexOf(event.target as HTMLButtonElement);
    const next = { ArrowRight: now + 1, ArrowLeft: now - 1, Home: 0, End: tiles.length - 1 }[event.key];
    if (now < 0 || next === undefined) return;
    event.preventDefault();
    tiles[(next + tiles.length) % tiles.length].focus();
  };

  return (
    <div className="ns-strip">
      <div role="toolbar" aria-label={t(TEXT.devices)} aria-description={t(TEXT.listHelp)} className="ns-tiles" onKeyDown={along}>
        {GROUPS.map((group) => (
          <div key={group.id} role="group" aria-label={t(group.name)} className="ns-group">
            <p aria-hidden="true">{t(group.name)}</p>
            {MODEL_IDS.filter((id) => CATALOG[id].group === group.id).map((id) => (
              <button
                key={id}
                type="button"
                tabIndex={id === stop ? 0 : -1}
                aria-label={t(TEXT.add, { count: amount, name: t(CATALOG[id].name) })}
                title={`${t(CATALOG[id].name)}. ${t(CATALOG[id].what)} ${t(TEXT.listHelp)}`}
                onFocus={() => setStop(id)}
                onPointerDown={(event) => down(event, id)}
                onPointerMove={move}
                onPointerUp={up}
                onPointerCancel={cancel}
                onClick={() => click(id)}
                className="ns-tile"
              >
                <ArtIcon model={id} size={34} />
                <span>{t(TILE[id])}</span>
              </button>
            ))}
          </div>
        ))}
      </div>
      <div className="ns-amount">
        <label htmlFor="ns-quantity">{t(TEXT.quantity)}</label>
        <div className="flex items-center gap-1">
          <IconButton size="sm" icon="minus" className="max-sm:hidden" label={t(TEXT.fewer)} disabled={amount <= 1} onClick={() => setTyped(String(amount - 1))} />
          <input id="ns-quantity" type="number" inputMode="numeric" min={1} max={MOST} value={typed} onChange={(event) => setTyped(event.target.value)} onFocus={(event) => event.target.select()} onBlur={() => setTyped(String(amount))} />
          <IconButton size="sm" icon="plus" className="max-sm:hidden" label={t(TEXT.more)} disabled={amount >= MOST} onClick={() => setTyped(String(amount + 1))} />
        </div>
      </div>
      {ghost && (
        <div className="ns-ghost" style={{ left: ghost.x, top: ghost.y }} aria-hidden="true">
          <ArtIcon model={ghost.model} size={64} />
          {amount > 1 && <span>×{amount}</span>}
        </div>
      )}
    </div>
  );
}
