/**
 * Where things stand in the room and where the camera is. Units are CSS pixels:
 * x to the right, y down, z towards the viewer, with the middle of the main
 * screen at the origin. At a distance of `PERSPECTIVE` one unit is one pixel on
 * screen, so the terminal is read at its natural size and stays sharp.
 */
export type ViewId = 'room' | 'terminal' | 'board' | 'side';

export interface Size {
  width: number;
  height: number;
}

export interface Placement extends Size {
  x: number;
  y: number;
  z: number;
  /** Degrees around the vertical axis; positive turns the front to the right. */
  turn: number;
}

export interface Camera {
  /** The point the camera looks at. */
  target: [x: number, y: number, z: number];
  distance: number;
  /** Degrees to the right of, and above, the target. */
  yaw: number;
  pitch: number;
}

export const PERSPECTIVE = 1100;
export const LOOK = { yaw: 34, up: 20, down: -4 } as const;
export const RESTING: Look = { yaw: -13, pitch: 7 };

export interface Look {
  yaw: number;
  pitch: number;
}

export interface RoomLayout {
  screen: Placement;
  side: Placement;
  board: Placement;
  /** Height of the desk top and of the floor. */
  desk: number;
  floor: number;
}

const clamp = (value: number, low: number, high: number): number => Math.min(high, Math.max(low, value));
/** Halves of odd sizes would put text between two pixels. */
const even = (value: number): number => 2 * Math.round(value / 2);

/** The main screen is as large as the stage allows; everything else is placed around it. */
export function roomLayout(stage: Size): RoomLayout {
  const width = even(clamp(stage.width - 56, 280, 1400));
  const height = even(clamp(stage.height - 128, 260, 900));
  const desk = height / 2 + 86;
  return {
    screen: { width, height, x: 0, y: 0, z: 0, turn: 0 },
    side: { width: 400, height: 280, x: -(width / 2 + 236), y: desk - 208, z: 96, turn: 32 },
    board: { width: 560, height: 420, x: width / 2 + 210, y: -height / 2 - 60, z: -468, turn: 0 },
    desk,
    floor: desk + 420,
  };
}

/** Far enough away for something of this size, with a margin, to fit on the stage. */
const fit = (stage: Size, thing: Size, margin: number): number => PERSPECTIVE * Math.max((thing.width + margin) / stage.width, (thing.height + margin) / stage.height);

export function cameraFor(view: ViewId, stage: Size, look: Look = RESTING): Camera {
  const room = roomLayout(stage);
  const facing = ({ x, y, z, turn, width, height }: Placement, margin: number): Camera => ({ target: [x, y, z], distance: fit(stage, { width, height }, margin), yaw: turn, pitch: 0 });
  switch (view) {
    case 'terminal':
      return { target: [0, 0, 0], distance: PERSPECTIVE, yaw: 0, pitch: 0 };
    case 'board':
      return facing(room.board, 90);
    case 'side':
      return facing(room.side, 70);
    case 'room': {
      // A larger screen pushes the things beside it outwards, so there is more to take in.
      const seen = clamp(stage.width * 2.1, 1150, room.screen.width + 1460);
      return { target: [30, -40, -40], distance: (PERSPECTIVE * seen) / stage.width, yaw: look.yaw, pitch: look.pitch };
    }
  }
}

/** Turns the head by dragging: the room follows the pointer. */
export function lookAround(from: Look, dx: number, dy: number): Look {
  return { yaw: clamp(from.yaw - dx * 0.14, -LOOK.yaw, LOOK.yaw), pitch: clamp(from.pitch + dy * 0.1, LOOK.down, LOOK.up) };
}

const n = (value: number): number => Math.round(value * 100) / 100;

/** The same list of functions for every camera, so CSS can move smoothly between any two. */
export function worldTransform({ target: [x, y, z], distance, yaw, pitch }: Camera): string {
  return `translateZ(${n(PERSPECTIVE - distance)}px) rotateX(${n(-pitch)}deg) rotateY(${n(-yaw)}deg) translate3d(${n(-x)}px, ${n(-y)}px, ${n(-z)}px)`;
}

export const placed = ({ x, y, z, turn }: Pick<Placement, 'x' | 'y' | 'z' | 'turn'>): string => `translate3d(${n(x)}px, ${n(y)}px, ${n(z)}px) rotateY(${n(turn)}deg)`;
