/**
 * Building labels for a focused island. An island holds up to seventeen buildings
 * within a few hundred pixels, so labels placed on the buildings themselves
 * pile up. Instead each label goes into a column beside the island and is
 * joined to its building by a leader line, like the callouts on a map plate.
 *
 * Everything here is in one coordinate space: screen pixels relative to the
 * island's centre, at the zoom the island is framed at.
 */
export interface CalloutAnchor {
  id: string;
  x: number;
  y: number;
}

export interface CalloutBox {
  /** x of the left column (labels end here) and of the right column (labels start here). */
  left: number;
  right: number;
  /** Vertical range label centres may use. */
  top: number;
  bottom: number;
  /** Minimum distance between two label centres in a column. */
  rowHeight: number;
}

export interface Callout {
  id: string;
  side: 'left' | 'right';
  /** Where the label attaches to its leader line. */
  x: number;
  y: number;
}

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

function column(items: readonly CalloutAnchor[], side: Callout['side'], range: CalloutBox): Callout[] {
  // More labels than fit beside the island: the column grows past both ends alike, which keeps the lines short.
  const missing = Math.max(0, (items.length - 1) * range.rowHeight - (range.bottom - range.top));
  const box = { ...range, top: range.top - missing / 2, bottom: range.bottom + missing / 2 };
  // Sorting by height means leader lines in one column never cross.
  const sorted = [...items].sort((a, b) => a.y - b.y || a.id.localeCompare(b.id));
  const ys = sorted.map((anchor) => clamp(anchor.y, box.top, box.bottom));
  for (let i = 1; i < ys.length; i++) ys[i] = Math.max(ys[i], ys[i - 1] + box.rowHeight);
  // If pushing down ran past the bottom, pull the column back up from the end.
  const last = ys.length - 1;
  if (last >= 0 && ys[last] > box.bottom) {
    ys[last] = box.bottom;
    for (let i = last - 1; i >= 0; i--) ys[i] = Math.min(ys[i], ys[i + 1] - box.rowHeight);
  }
  const x = side === 'left' ? box.left : box.right;
  return sorted.map((anchor, index) => ({ id: anchor.id, side, x, y: ys[index] }));
}

/**
 * Assigns every anchor a label slot. A building's label goes to the side it
 * stands on; when one side would be overfull, the buildings nearest the middle
 * move across.
 */
export function layoutCallouts(anchors: readonly CalloutAnchor[], box: CalloutBox): Callout[] {
  const centre = (box.left + box.right) / 2;
  // When both columns together are too short, each takes half instead of one taking the whole surplus.
  const capacity = Math.max(1, Math.floor((box.bottom - box.top) / box.rowHeight) + 1, Math.ceil(anchors.length / 2));
  const byX = [...anchors].sort((a, b) => a.x - b.x || a.id.localeCompare(b.id));
  // `split` is how many anchors, counted from the left, go to the left column.
  let split = byX.filter((anchor) => anchor.x < centre).length;
  const uneven = () => Math.abs(split - (byX.length - split)) > 2;
  while (split > 0 && (split > capacity || (uneven() && split > byX.length - split))) split--;
  while (split < byX.length && (byX.length - split > capacity || (uneven() && split < byX.length - split))) split++;
  return [...column(byX.slice(0, split), 'left', box), ...column(byX.slice(split), 'right', box)];
}
