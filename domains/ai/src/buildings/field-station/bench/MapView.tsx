import { useCallback, useMemo, useState } from 'react';
import { useT } from '@techverse/i18n';
import { amount, Pick, Pixels, Section } from '../../../bench';
import type { CustomerColumn } from '../engine/customers';
import { useNumbers } from '../numbers';
import { useJob } from '../useJob';
import type { Fit } from './fit';
import { AXES, mapKey, SIDE, startMap, type ModelMap } from './map';
import { TEXT } from './text';

/** Chances from here on are drawn in the brightest colour. */
const BRIGHTEST = 0.7;

interface Axes {
  across: CustomerColumn;
  up: CustomerColumn;
}

/** The answer of the model over two columns, with the customers it learned from on top. */
export function MapView({ fit, columns, level }: { fit: Fit | null; columns: readonly CustomerColumn[]; level: number }) {
  const t = useT();
  const [wanted, setWanted] = useState<Axes>({ across: 'logins_30d', up: 'monthly_fee' });
  const offered = AXES.filter((name) => columns.includes(name));
  const others = offered.filter((name) => name !== wanted.across && name !== wanted.up);
  const across = offered.includes(wanted.across) ? wanted.across : others[0];
  const up = offered.includes(wanted.up) ? wanted.up : others[across === others[0] ? 1 : 0];
  const options = (taken: CustomerColumn) => offered.filter((name) => name !== taken).map((name) => ({ value: name, label: name }));

  return (
    <Section title={t(TEXT.map)}>
      {across && up ? (
        <>
          <div className="mb-2 grid grid-cols-2 gap-2">
            <Pick label={t(TEXT.across)} value={across} options={options(up)} onChange={(next) => setWanted({ across: next, up })} />
            <Pick label={t(TEXT.up)} value={up} options={options(across)} onChange={(next) => setWanted({ across, up: next })} />
          </div>
          <MapPicture fit={fit} across={across} up={up} level={level} />
          <p className="mt-1.5 max-w-[340px] text-[11px] leading-snug text-ink-mute">{t(TEXT.mapNote)}</p>
        </>
      ) : (
        <p className="text-xs text-ink-mute">{t(TEXT.noMap)}</p>
      )}
    </Section>
  );
}

function MapPicture({ fit, across, up, level }: Axes & { fit: Fit | null; level: number }) {
  const t = useT();
  const { n } = useNumbers();
  const [map, setMap] = useState<ModelMap | null>(null);
  const job = useMemo(() => (fit && fit.setup.columns.includes(across) && fit.setup.columns.includes(up) ? startMap(fit, across, up) : null), [fit, across, up]);
  useJob(job, { frames: 12, onResult: setMap });

  const current = map && fit && map.key === mapKey(fit.key, across, up) ? map : null;
  const picture = current?.pictures[level];
  const paint = useCallback(
    (context: CanvasRenderingContext2D) => {
      const image = context.createImageData(SIDE, SIDE);
      for (let i = 0; i < SIDE * SIDE; i++) image.data.set([...amount((picture?.[i] ?? 0) / BRIGHTEST), 255], i * 4);
      context.putImageData(image, 0, 0);
    },
    [picture],
  );
  const percent = (pick: (a: number, b: number) => number) => Math.round(100 * (picture?.reduce((a, b) => pick(a, b)) ?? 0));

  return (
    <div className="relative aspect-square w-full max-w-[340px] overflow-hidden rounded-xl border border-line">
      <Pixels label={t(TEXT.mapLabel, { across, up, low: percent(Math.min), high: percent(Math.max) })} width={SIDE} height={SIDE} paint={paint} className="absolute inset-0 h-full w-full" />
      {current && (
        <svg viewBox="0 0 100 100" className="absolute inset-0 h-full w-full" aria-hidden="true">
          {current.customers.map(({ x, y, left }, i) =>
            left ? (
              <path key={i} d={`M${100 * x - 1.3} ${98.7 - 100 * y}l2.6 2.6m0 -2.6l-2.6 2.6`} stroke="#ffffff" strokeWidth={0.8} />
            ) : (
              <circle key={i} cx={100 * x} cy={100 - 100 * y} r={0.95} fill="none" stroke="#b9c0ee" strokeOpacity={0.65} strokeWidth={0.45} />
            ),
          )}
          <g className="fill-ink font-mono text-[3.6px]" stroke="#070a20" strokeWidth={0.7} paintOrder="stroke">
            <text x={2} y={97.5}>
              {n(current.across.from)}
            </text>
            <text x={98} y={97.5} textAnchor="end">
              {`${across} ${n(current.across.to)}`}
            </text>
            <text x={2} y={5}>
              {`${up} ${n(current.up.to)}`}
            </text>
          </g>
        </svg>
      )}
    </div>
  );
}
