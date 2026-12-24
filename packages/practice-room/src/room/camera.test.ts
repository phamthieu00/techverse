import { describe, expect, it } from 'vitest';
import { cameraFor, lookAround, PERSPECTIVE, roomLayout, worldTransform } from './camera';

describe('the camera', () => {
  const desktop = { width: 1000, height: 620 };
  const phone = { width: 340, height: 520 };

  it('shows the terminal at its natural size, without any turn', () => {
    expect(worldTransform(cameraFor('terminal', desktop))).toBe('translateZ(0px) rotateX(0deg) rotateY(0deg) translate3d(0px, 0px, 0px)');
    for (const stage of [desktop, phone]) {
      const { screen: main } = roomLayout(stage);
      expect(main.width).toBeLessThan(stage.width);
      expect(main.height).toBeLessThan(stage.height);
      expect([main.width % 2, main.height % 2]).toEqual([0, 0]);
    }
  });

  it('looks straight at the board and the second screen, close enough to read and far enough to fit', () => {
    for (const stage of [desktop, phone]) {
      for (const [view, thing] of [['board', roomLayout(stage).board], ['side', roomLayout(stage).side]] as const) {
        const camera = cameraFor(view, stage);
        const scale = PERSPECTIVE / camera.distance;
        expect(camera.yaw).toBe(thing.turn);
        expect(thing.width * scale).toBeLessThan(stage.width);
        expect(thing.height * scale).toBeLessThan(stage.height);
      }
    }
  });

  it('turns only so far', () => {
    expect(lookAround({ yaw: 0, pitch: 0 }, -5000, 5000)).toEqual({ yaw: 34, pitch: 20 });
    expect(lookAround({ yaw: 0, pitch: 0 }, 5000, -5000)).toEqual({ yaw: -34, pitch: -4 });
  });
});
