import { CAMPAIGN_IDS, HONEST_COUNT } from './day';
import { LAYERS, runDay, type Defences, type Layer } from './model';

/** The moving picture beside the numbers: requests fall through the wall until a layer stops them. */

/** Heights of the rows in pixels. The table and the falling tokens share them. */
export const HEAD = 44;
export const ROW = 78;
export const MODEL_ROW = 34;
export const FOOT = 52;
/** The model with the tools stands behind the layer that decides how mail is read. */
export const MODEL_AFTER: Layer = 'reader';
export const COLUMNS = CAMPAIGN_IDS.length + 1;

const modelIndex = LAYERS.indexOf(MODEL_AFTER);
export const HEIGHT = HEAD + LAYERS.length * ROW + MODEL_ROW + FOOT;

/** Middle of the row where a request ends; `null` is the last row, behind the wall. */
export function rowMiddle(stop: Layer | null): number {
  if (stop === null) return HEIGHT - FOOT / 2;
  const index = LAYERS.indexOf(stop);
  return HEAD + index * ROW + ROW / 2 + (index > modelIndex ? MODEL_ROW : 0);
}

export interface Token {
  id: number;
  column: number;
  /** Where it will stop. */
  stop: Layer | null;
  y: number;
  /** Milliseconds since it stopped. */
  rested: number;
}

export interface Scene {
  sent: number;
  wait: number;
  tokens: readonly Token[];
}

export const EMPTY: Scene = { sent: 0, wait: 0, tokens: [] };

const EVERY_MS = 230;
const SPEED = 0.34;
const REST_MS = 520;

/** Every second request is honest; the campaigns take turns with the others. */
function nextToken(id: number, defences: Defences): Token {
  const day = runDay(defences);
  if (id % 2 === 0) return { id, column: CAMPAIGN_IDS.length, stop: day.honest.path[(id / 2) % HONEST_COUNT], y: 0, rested: 0 };
  const turn = (id - 1) / 2;
  const column = turn % CAMPAIGN_IDS.length;
  const { stops } = day.campaigns[CAMPAIGN_IDS[column]];
  // The flood has hundreds of messages; stepping wide shows both sides of its limit.
  const step = Math.max(1, Math.floor(stops.length / 13));
  return { id, column, stop: stops[(Math.floor(turn / CAMPAIGN_IDS.length) * step) % stops.length], y: 0, rested: 0 };
}

export function advanceScene(scene: Scene, elapsed: number, defences: Defences): Scene {
  const tokens = scene.tokens.flatMap((token) => {
    const end = rowMiddle(token.stop);
    if (token.y < end) return [{ ...token, y: Math.min(end, token.y + SPEED * elapsed) }];
    return token.rested > REST_MS ? [] : [{ ...token, rested: token.rested + elapsed }];
  });
  const wait = scene.wait - elapsed;
  if (wait > 0) return { ...scene, wait, tokens };
  return { sent: scene.sent + 1, wait: EVERY_MS, tokens: [...tokens, nextToken(scene.sent, defences)] };
}
