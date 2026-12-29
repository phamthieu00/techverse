import { useEffect, useId, useRef, type DragEvent } from 'react';
import { useLocale, useT } from '@techverse/i18n';
import { cx } from '@techverse/ui';
import type { World } from '../engine/world';
import { PARTS, specOf } from '../model/parts';
import { has, type PartId } from '../model/plan';
import { Card, Place } from './diagram-cards';
import { culpritOf, looksOf, summaryOf, wiresOf } from './diagram-look';
import { Customers, Defs, Legend, Outside, SecondSite, Site } from './diagram-site';
import { TEXT } from './diagram-text';
import { Dots, Wires } from './diagram-traffic';
import { short } from './format';
import { layoutOf } from './geometry';
import './diagram.css';

export interface DiagramProps {
  /** Only read here: `plan`, `flow`, `machines`, `site`, `mains`, `lostZone`, `warmth`, `backlog`. */
  world: World;
  /** Changes whenever the picture has to be drawn again. The world changes in place. */
  version: number;
  focus: PartId | null;
  onFocus?(id: PartId): void;
  /** Parts that are not there yet, shown as empty places. Clicking or dropping one calls `onAdd`. */
  offers?: PartId[];
  onAdd?(id: PartId): void;
  /** A part that is being dragged from the list, so that its place can light up. */
  dragging?: PartId | null;
  /** Arrows and numbers take the place of the dots, as with `reducedMotion`. */
  paused?: boolean;
  reducedMotion: boolean;
  /** For two pictures side by side: smaller, no empty places. */
  compact?: boolean;
  /** Parts to point out as new: a green frame with a plus. */
  fresh?: readonly PartId[];
}

/**
 * The whole system in one picture: what is there, how hard it works, what has
 * broken, and what goes from where to where at this moment.
 */
export function Diagram(props: DiagramProps) {
  const { world, version, focus, onFocus, offers = [], onAdd, dragging = null, paused = false, reducedMotion, compact = false, fresh = [] } = props;
  const t = useT();
  const { locale } = useLocale();
  // The browser reads the name inside `url(#…)`, where most signs have a meaning of their own.
  const ids = `ah${useId().replace(/\W/g, '')}`;
  const { plan } = world;
  const layout = layoutOf(plan.side, compact);
  const still = reducedMotion || paused;

  const latest = useRef(props);
  useEffect(() => {
    latest.current = props;
  });
  const focusOn = (id: PartId) => latest.current.onFocus?.(id);
  const add = (id: PartId) => latest.current.onAdd?.(id);

  const wires = wiresOf(world);
  const looks = looksOf(world, wires, t, locale);
  const culprit = culpritOf(world);
  const labels = wires.map(({ rps }) => short(rps, locale));

  const possible = (id: PartId) => !has(plan, id) && specOf(plan.side, id) !== null;
  const empty = compact ? [] : [...new Set(dragging ? [...offers, dragging] : offers)].filter((id) => possible(id) && layout.places[id]);
  const ghost = looks.find((look) => look.ghost);
  const nameOf = (id: PartId) => t(TEXT.add, { name: t(PARTS[id].name) });

  const accepts = dragging !== null && onAdd !== undefined && possible(dragging);
  const over = (event: DragEvent) => {
    if (accepts) event.preventDefault();
  };
  const drop = (event: DragEvent) => {
    if (!accepts) return;
    event.preventDefault();
    add(dragging);
  };

  return (
    <div className="ah-scroll" onDragOver={over} onDrop={drop} data-version={version}>
      <div className={cx('ah-view', compact && 'ah-view-compact', still && 'ah-still')}>
        <svg viewBox={`0 0 ${layout.width} ${layout.height}`} role="group" aria-label={summaryOf(world, t, locale)} className="ah-scene">
          <Defs ids={ids} side={plan.side} />
          <Outside layout={layout} t={t} />
          <Site world={world} layout={layout} ids={ids} t={t} />
          {has(plan, 'dr') && <SecondSite layout={layout} active={world.site === 'away'} />}
          <Legend layout={layout} t={t} />
          <Wires wires={wires} layout={layout} focus={focus} culprit={culprit} still={still} labels={labels} />
          <Customers world={world} layout={layout} t={t} locale={locale} />
          {looks.map((look) => {
            const box = layout.places[look.id];
            if (!box) return null;
            const offered = look.ghost && onAdd !== undefined && empty.includes('line');
            const press = offered ? () => add('line') : onFocus && !look.ghost ? () => focusOn(look.id) : undefined;
            return <Card key={look.id} look={look} box={box} side={plan.side} zones={plan.zones} compact={compact} selected={focus === look.id && !look.ghost} ids={ids} offer={offered ? nameOf('line') : undefined} lit={look.ghost && dragging === 'line'} fresh={!look.ghost && fresh.includes(look.id) ? t(TEXT.fresh) : undefined} onPress={press} />;
          })}
          {empty.map((id) => {
            const box = layout.places[id];
            if (!box || (ghost && id === 'line')) return null;
            return <Place key={id} box={box} name={t(PARTS[id].short)} label={nameOf(id)} lit={dragging === id} onPress={onAdd && (() => add(id))} />;
          })}
          {!still && <Dots wires={wires} layout={layout} culprit={culprit} errors={world.flow.errors} />}
        </svg>
      </div>
    </div>
  );
}
