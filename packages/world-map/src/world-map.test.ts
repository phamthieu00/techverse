import { describe, expect, it } from 'vitest';
import { layoutCallouts, type CalloutAnchor, type CalloutBox } from './callouts';
import { constrain, frame, interpolate, NO_INSETS, zoomAround, type Camera } from './camera';

const toScreen = (camera: Camera, point: { x: number; y: number }) => ({
  x: point.x * camera.zoom + camera.x,
  y: point.y * camera.zoom + camera.y,
});

describe('camera math', () => {
  it('zooms around a point without moving what is under it', () => {
    const camera = { x: 40, y: -20, zoom: 1.2 };
    const cursor = { x: 300, y: 200 };
    const world = { x: (cursor.x - camera.x) / camera.zoom, y: (cursor.y - camera.y) / camera.zoom };
    const zoomed = zoomAround(camera, cursor, 2.5);
    expect(zoomed.zoom).toBe(2.5);
    const after = toScreen(zoomed, world);
    expect(after.x).toBeCloseTo(cursor.x);
    expect(after.y).toBeCloseTo(cursor.y);
  });

  it('frames a rect in the space the overlays leave free', () => {
    const viewport = { width: 1440, height: 900 };
    const rect = { x: 1000, y: 600, width: 400, height: 300 };
    const insets = { top: 72, right: 480, bottom: 0, left: 0 };
    const camera = frame(viewport, rect, insets, 0.2, 4);
    const centre = toScreen(camera, { x: 1200, y: 750 });
    expect(centre.x).toBeCloseTo((1440 - 480) / 2);
    expect(centre.y).toBeCloseTo(72 + (900 - 72) / 2);
    // The tighter axis fills the free space exactly.
    expect(camera.zoom).toBeCloseTo(Math.min(960 / 400, 828 / 300));
    expect(frame(viewport, rect, NO_INSETS, 0.2, 1).zoom).toBe(1);
  });

  it('keeps part of the world on screen', () => {
    const viewport = { width: 1000, height: 800 };
    const world = { width: 3000, height: 2000 };
    const lost = constrain({ x: 99_999, y: -99_999, zoom: 1 }, viewport, world);
    const keep = 800 * 0.35;
    expect(lost.x).toBe(1000 - keep);
    expect(lost.y).toBe(keep - 2000);
  });

  it('flies between cameras with its ends exact and zoom changing geometrically', () => {
    const viewport = { width: 1000, height: 800 };
    const from = { x: 0, y: 0, zoom: 0.5 };
    const to = { x: -800, y: -600, zoom: 2 };
    const start = interpolate(from, to, 0, viewport);
    const end = interpolate(from, to, 1, viewport);
    expect(start.x).toBeCloseTo(from.x);
    expect(start.y).toBeCloseTo(from.y);
    expect(end.x).toBeCloseTo(to.x);
    expect(end.y).toBeCloseTo(to.y);
    expect(interpolate(from, to, 0.5, viewport).zoom).toBeCloseTo(1);
  });
});

describe('layoutCallouts', () => {
  const box: CalloutBox = { left: -300, right: 300, top: -200, bottom: 200, rowHeight: 50 };

  const sameSide = (callouts: ReturnType<typeof layoutCallouts>, side: 'left' | 'right') =>
    callouts.filter((callout) => callout.side === side);

  it('places each label on the side its building stands on, in height order', () => {
    const anchors: CalloutAnchor[] = [
      { id: 'w1', x: -50, y: 30 },
      { id: 'w2', x: -80, y: -40 },
      { id: 'e1', x: 60, y: 10 },
    ];
    const callouts = layoutCallouts(anchors, box);
    expect(sameSide(callouts, 'left').map((callout) => callout.id)).toEqual(['w2', 'w1']);
    expect(sameSide(callouts, 'right').map((callout) => callout.id)).toEqual(['e1']);
    expect(sameSide(callouts, 'left').every((callout) => callout.x === box.left)).toBe(true);
  });

  it('never overlaps labels and stays inside the box', () => {
    const anchors = Array.from({ length: 6 }, (_, index) => ({ id: `b${index}`, x: -10 - index, y: 0 }));
    const callouts = layoutCallouts(anchors, box);
    for (const side of ['left', 'right'] as const) {
      const ys = sameSide(callouts, side).map((callout) => callout.y);
      for (let i = 1; i < ys.length; i++) expect(ys[i] - ys[i - 1]).toBeGreaterThanOrEqual(box.rowHeight);
      for (const y of ys) {
        expect(y).toBeGreaterThanOrEqual(box.top);
        expect(y).toBeLessThanOrEqual(box.bottom);
      }
    }
  });

  it('shares a surplus between both columns and lets it stick out evenly', () => {
    // 22 labels for two columns with room for nine each.
    const anchors = Array.from({ length: 22 }, (_, index) => ({ id: `b${String(index).padStart(2, '0')}`, x: -110 + index * 10, y: 190 }));
    const callouts = layoutCallouts(anchors, box);
    for (const side of ['left', 'right'] as const) {
      const ys = sameSide(callouts, side).map((callout) => callout.y);
      expect(ys).toHaveLength(11);
      for (let i = 1; i < ys.length; i++) expect(ys[i] - ys[i - 1]).toBeGreaterThanOrEqual(box.rowHeight);
      expect(box.top - ys[0]).toBe(ys[10] - box.bottom);
    }
  });

  it('moves the buildings nearest the middle across when one side is crowded', () => {
    const anchors = Array.from({ length: 8 }, (_, index) => ({ id: `b${index}`, x: -100 + index * 5, y: index * 10 - 40 }));
    const callouts = layoutCallouts(anchors, box);
    expect(callouts).toHaveLength(8);
    const right = sameSide(callouts, 'right').map((callout) => callout.id);
    expect(right.length).toBeGreaterThanOrEqual(3);
    // Those moved are the right-most (closest to the centre) ones.
    expect(right).toContain('b7');
    expect(right).not.toContain('b0');
  });
});
