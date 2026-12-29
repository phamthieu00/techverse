import { useCallback } from 'react';
import { useT } from '@techverse/i18n';
import { css, Pixels, signed } from '../../../bench';
import { featureOf, type Feature, type Point } from '../engine/data';
import { sigmoid } from '../engine/net';
import type { Session } from '../engine/session';
import { FEATURE_NAME, TEXT } from './text';

const GRID = 44;
/** The plane that is drawn reaches a little beyond the data. */
const EDGE = 1.15;
const place = (index: number, count: number) => ((index + 0.5) / count) * 2 * EDGE - EDGE;
const onScreen = (value: number) => ((value + EDGE) / (2 * EDGE)) * 100;

interface MapProps {
  session: Session;
  features: readonly Feature[];
  points: readonly Point[];
  /** Changes whenever the network has learned something. */
  version: number;
}

/** The border between the classes, with the training points on top. */
export function BorderMap({ session, features, points, version }: MapProps) {
  const t = useT();
  const paint = useCallback(
    (context: CanvasRenderingContext2D) => {
      const image = context.createImageData(GRID, GRID);
      for (let row = 0; row < GRID; row++) {
        for (let col = 0; col < GRID; col++) {
          const x = place(col, GRID);
          const y = -place(row, GRID);
          const share = sigmoid(session.net.forward(features.map((id) => featureOf[id](x, y))));
          image.data.set([...signed((share * 2 - 1) * 0.75).map(Math.round), 255], (row * GRID + col) * 4);
        }
      }
      context.putImageData(image, 0, 0);
    },
    // The network changes in place; the version says so.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [session, features, version],
  );
  return (
    <div className="relative aspect-square w-full overflow-hidden rounded-xl border border-line">
      <Pixels label={t(TEXT.map)} width={GRID} height={GRID} paint={paint} crisp={false} className="absolute inset-0 h-full w-full" />
      <svg viewBox="0 0 100 100" className="absolute inset-0 h-full w-full" aria-hidden="true">
        {points.map((point, index) => {
          const right = session.net.forward(features.map((id) => featureOf[id](point.x, point.y))) > 0 === (point.label === 1);
          const color = css(signed(point.label ? 1 : -1));
          const look = right ? { fill: color, stroke: '#0b1030', strokeWidth: 0.5 } : { fill: '#0b1030', stroke: '#eef0ff', strokeWidth: 0.7 };
          const cx = onScreen(point.x);
          const cy = onScreen(-point.y);
          return point.label ? <circle key={index} cx={cx} cy={cy} r={1.35} {...look} /> : <rect key={index} x={cx - 1.2} y={cy - 1.2} width={2.4} height={2.4} {...look} />;
        })}
      </svg>
    </div>
  );
}

const TILE = 30;
const CELLS = 15;
const STEP_X = 84;
const STEP_Y = 37;
const SCALE = 2;

/** Every neuron with the part of the plane it answers to, and the weights between them. */
export function NetworkPicture({ session, features, version }: Omit<MapProps, 'points'>) {
  const t = useT();
  const { sizes } = session.net;
  const tallest = Math.max(...sizes);
  const width = 34 + (sizes.length - 1) * STEP_X + TILE + 6;
  const height = tallest * STEP_Y + 6;
  const paint = useCallback(
    (context: CanvasRenderingContext2D) => {
      const { net } = session;
      const at = (layer: number, index: number): [number, number] => [34 + layer * STEP_X, height / 2 + (index - (net.sizes[layer] - 1) / 2) * STEP_Y - TILE / 2];
      const answers = net.sizes.map((size) => Array.from({ length: size }, () => new Float64Array(CELLS * CELLS)));
      for (let cell = 0; cell < CELLS * CELLS; cell++) {
        const x = place(cell % CELLS, CELLS);
        const y = -place(Math.floor(cell / CELLS), CELLS);
        net.forward(features.map((id) => featureOf[id](x, y)));
        net.outputs.forEach((layer, l) => layer.forEach((value, n) => { answers[l][n][cell] = value; }));
      }
      context.setTransform(SCALE, 0, 0, SCALE, 0, 0);
      context.clearRect(0, 0, width, height);
      net.weights.forEach((layer, l) => {
        const from = net.sizes[l];
        layer.forEach((weight, index) => {
          const [x0, y0] = at(l, index % from);
          const [x1, y1] = at(l + 1, Math.floor(index / from));
          context.beginPath();
          context.moveTo(x0 + TILE, y0 + TILE / 2);
          context.bezierCurveTo(x0 + TILE + 24, y0 + TILE / 2, x1 - 24, y1 + TILE / 2, x1, y1 + TILE / 2);
          context.strokeStyle = css(signed(weight > 0 ? 1 : -1));
          context.globalAlpha = Math.min(1, 0.12 + Math.abs(weight) * 0.3);
          context.lineWidth = Math.min(5, 0.4 + Math.abs(weight) * 1.1);
          // A negative weight is dashed, so its sign does not depend on the colour.
          context.setLineDash(weight < 0 ? [4, 3] : []);
          context.stroke();
        });
      });
      context.globalAlpha = 1;
      context.setLineDash([]);
      answers.forEach((layer, l) =>
        layer.forEach((values, n) => {
          const [left, top] = at(l, n);
          const most = values.reduce((peak, value) => Math.max(peak, Math.abs(value)), 1e-9);
          values.forEach((value, cell) => {
            context.fillStyle = css(signed(value / most));
            context.fillRect(left + ((cell % CELLS) * TILE) / CELLS, top + (Math.floor(cell / CELLS) * TILE) / CELLS, TILE / CELLS + 0.4, TILE / CELLS + 0.4);
          });
          context.strokeStyle = 'rgba(185, 192, 238, 0.6)';
          context.lineWidth = 1;
          context.strokeRect(left, top, TILE, TILE);
        }),
      );
      context.fillStyle = '#b9c0ee';
      context.font = '11px monospace';
      context.textAlign = 'right';
      features.forEach((id, n) => context.fillText(FEATURE_NAME[id], 29, at(0, n)[1] + TILE / 2 + 4));
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [session, features, version, width, height],
  );
  return (
    <div className="overflow-x-auto">
      <Pixels label={t(TEXT.picture)} width={width * SCALE} height={height * SCALE} paint={paint} crisp={false} className="mx-auto h-auto max-w-full" />
    </div>
  );
}
