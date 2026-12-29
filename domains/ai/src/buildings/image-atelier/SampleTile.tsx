import { useMemo } from 'react';
import { SIZE } from './glyphs';
import { Picture } from './Picture';

/** A picture as the diffusion model holds it, from -1 to 1 and beyond, cut off to what a screen can show. */
export function SampleTile({ x, label }: { x: Float64Array; label: string }) {
  const img = useMemo(() => ({ w: SIZE, h: SIZE, data: x.map((value) => (value + 1) / 2) }), [x]);
  return <Picture img={img} label={label} className="w-full rounded-md border border-line" />;
}
