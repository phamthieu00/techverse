import { useCallback, useEffect, useMemo, useRef, type PointerEvent as ReactPointerEvent, type RefObject } from 'react';
import { animate, useMotionValue, type MotionValue } from 'motion/react';

/** The camera maps world to screen: `screen = world * zoom + (x, y)`. */
export interface Camera {
  x: number;
  y: number;
  zoom: number;
}

export interface Size {
  width: number;
  height: number;
}

export interface Rect extends Size {
  x: number;
  y: number;
}

export interface Insets {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export const NO_INSETS: Insets = { top: 0, right: 0, bottom: 0, left: 0 };

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** Changes zoom while keeping the world point under `point` (screen px) fixed. */
export function zoomAround(camera: Camera, point: { x: number; y: number }, zoom: number): Camera {
  const worldX = (point.x - camera.x) / camera.zoom;
  const worldY = (point.y - camera.y) / camera.zoom;
  return { x: point.x - worldX * zoom, y: point.y - worldY * zoom, zoom };
}

/** The camera that fits `rect` (world units) into the viewport minus `insets`. */
export function frame(viewport: Size, rect: Rect, insets: Insets, minZoom: number, maxZoom: number): Camera {
  const availableWidth = Math.max(1, viewport.width - insets.left - insets.right);
  const availableHeight = Math.max(1, viewport.height - insets.top - insets.bottom);
  const zoom = clamp(Math.min(availableWidth / rect.width, availableHeight / rect.height), minZoom, maxZoom);
  return {
    zoom,
    x: insets.left + availableWidth / 2 - (rect.x + rect.width / 2) * zoom,
    y: insets.top + availableHeight / 2 - (rect.y + rect.height / 2) * zoom,
  };
}

/** Keeps at least part of the world on screen, so the map cannot be lost. */
export function constrain(camera: Camera, viewport: Size, world: Size): Camera {
  const keep = Math.min(viewport.width, viewport.height) * 0.35;
  return {
    zoom: camera.zoom,
    x: clamp(camera.x, keep - world.width * camera.zoom, viewport.width - keep),
    y: clamp(camera.y, keep - world.height * camera.zoom, viewport.height - keep),
  };
}

/** Position along a flight: the focus point moves linearly, zoom geometrically. */
export function interpolate(from: Camera, to: Camera, t: number, viewport: Size): Camera {
  const centre = { x: viewport.width / 2, y: viewport.height / 2 };
  const focus = (camera: Camera) => ({ x: (centre.x - camera.x) / camera.zoom, y: (centre.y - camera.y) / camera.zoom });
  const [a, b] = [focus(from), focus(to)];
  const zoom = from.zoom * Math.pow(to.zoom / from.zoom, t);
  const x = a.x + (b.x - a.x) * t;
  const y = a.y + (b.y - a.y) * t;
  return { zoom, x: centre.x - x * zoom, y: centre.y - y * zoom };
}

export interface CameraOptions {
  viewportRef: RefObject<HTMLElement | null>;
  world: Size;
  minZoom: number;
  maxZoom: number;
  reducedMotion: boolean;
}

export interface CameraControls {
  x: MotionValue<number>;
  y: MotionValue<number>;
  zoom: MotionValue<number>;
  /** Glides to a camera; jumps when `immediate` or reduced motion is on. */
  flyTo(target: Camera, immediate?: boolean): void;
  zoomBy(factor: number): void;
  panBy(dx: number, dy: number): void;
  /** True right after a drag, so the click that ends it can be ignored. */
  consumeDrag(): boolean;
  bind: {
    onPointerDown(event: ReactPointerEvent): void;
    onPointerMove(event: ReactPointerEvent): void;
    onPointerUp(event: ReactPointerEvent): void;
    onPointerCancel(event: ReactPointerEvent): void;
  };
}

const DRAG_THRESHOLD = 6;

/** Pan, zoom and fly-to for the world map, driven by motion values (no re-renders). */
export function useCamera({ viewportRef, world, minZoom, maxZoom, reducedMotion }: CameraOptions): CameraControls {
  const x = useMotionValue(0);
  const y = useMotionValue(0);
  const zoom = useMotionValue(1);
  const flight = useRef<{ stop(): void } | null>(null);
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const gesture = useRef({ dragging: false, moved: 0, pinch: 0, dragged: false });
  const limits = useRef({ minZoom, maxZoom, world, reducedMotion });
  useEffect(() => {
    limits.current = { minZoom, maxZoom, world, reducedMotion };
  }, [minZoom, maxZoom, world, reducedMotion]);

  const viewport = useCallback((): Size => {
    const element = viewportRef.current;
    return { width: element?.clientWidth ?? 0, height: element?.clientHeight ?? 0 };
  }, [viewportRef]);

  const read = useCallback((): Camera => ({ x: x.get(), y: y.get(), zoom: zoom.get() }), [x, y, zoom]);

  const write = useCallback(
    (camera: Camera) => {
      const next = constrain(camera, viewport(), limits.current.world);
      x.set(next.x);
      y.set(next.y);
      zoom.set(next.zoom);
    },
    [viewport, x, y, zoom],
  );

  const stop = useCallback(() => {
    flight.current?.stop();
    flight.current = null;
  }, []);

  const flyTo = useCallback(
    (target: Camera, immediate = false) => {
      stop();
      if (immediate || limits.current.reducedMotion) {
        write(target);
        return;
      }
      const from = read();
      const size = viewport();
      flight.current = animate(0, 1, {
        duration: 0.95,
        ease: [0.22, 1, 0.36, 1],
        onUpdate: (t) => write(interpolate(from, target, t, size)),
      });
    },
    [read, stop, viewport, write],
  );

  const zoomAt = useCallback(
    (point: { x: number; y: number }, factor: number) => {
      stop();
      const camera = read();
      write(zoomAround(camera, point, clamp(camera.zoom * factor, limits.current.minZoom, limits.current.maxZoom)));
    },
    [read, stop, write],
  );

  const zoomBy = useCallback(
    (factor: number) => {
      const size = viewport();
      const camera = read();
      const target = zoomAround(
        camera,
        { x: size.width / 2, y: size.height / 2 },
        clamp(camera.zoom * factor, limits.current.minZoom, limits.current.maxZoom),
      );
      flyTo(constrain(target, size, limits.current.world));
    },
    [flyTo, read, viewport],
  );

  const panBy = useCallback(
    (dx: number, dy: number) => {
      stop();
      const camera = read();
      write({ ...camera, x: camera.x + dx, y: camera.y + dy });
    },
    [read, stop, write],
  );

  // Wheel: a mouse wheel or a trackpad pinch zooms, a two-finger scroll pans.
  useEffect(() => {
    const element = viewportRef.current;
    if (!element) return;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const bounds = element.getBoundingClientRect();
      const point = { x: event.clientX - bounds.left, y: event.clientY - bounds.top };
      const wheelLike = event.deltaMode !== 0 || (event.deltaX === 0 && Math.abs(event.deltaY) >= 40 && Number.isInteger(event.deltaY));
      if (event.ctrlKey || event.metaKey) zoomAt(point, Math.exp(-event.deltaY * 0.012));
      else if (wheelLike) zoomAt(point, Math.exp(-Math.sign(event.deltaY) * 0.18));
      else panBy(-event.deltaX, -event.deltaY);
    };
    element.addEventListener('wheel', onWheel, { passive: false });
    return () => element.removeEventListener('wheel', onWheel);
  }, [panBy, viewportRef, zoomAt]);

  useEffect(() => stop, [stop]);

  const bind = useMemo(() => {
    const release = (event: ReactPointerEvent) => {
      pointers.current.delete(event.pointerId);
      if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
      if (pointers.current.size === 0) {
        gesture.current.dragged = gesture.current.dragging;
        gesture.current.dragging = false;
      }
      gesture.current.pinch = 0;
    };
    return {
      onPointerDown(event: ReactPointerEvent) {
        if (event.pointerType === 'mouse' && event.button !== 0) return;
        pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
        gesture.current.moved = 0;
        gesture.current.dragged = false;
        gesture.current.pinch = 0;
      },
      onPointerMove(event: ReactPointerEvent) {
        const previous = pointers.current.get(event.pointerId);
        if (!previous) return;
        const current = { x: event.clientX, y: event.clientY };
        pointers.current.set(event.pointerId, current);

        if (pointers.current.size === 2) {
          const [a, b] = [...pointers.current.values()];
          const distance = Math.hypot(a.x - b.x, a.y - b.y);
          const bounds = event.currentTarget.getBoundingClientRect();
          if (gesture.current.pinch > 0 && distance > 0) {
            zoomAt({ x: (a.x + b.x) / 2 - bounds.left, y: (a.y + b.y) / 2 - bounds.top }, distance / gesture.current.pinch);
          }
          gesture.current.pinch = distance;
          gesture.current.dragging = true;
          return;
        }

        const dx = current.x - previous.x;
        const dy = current.y - previous.y;
        gesture.current.moved += Math.abs(dx) + Math.abs(dy);
        // Capture only once the pointer has really moved, so plain clicks still reach their target.
        if (!gesture.current.dragging && gesture.current.moved > DRAG_THRESHOLD) {
          gesture.current.dragging = true;
          event.currentTarget.setPointerCapture(event.pointerId);
        }
        if (gesture.current.dragging) panBy(dx, dy);
      },
      onPointerUp: release,
      onPointerCancel: release,
    };
  }, [panBy, zoomAt]);

  const consumeDrag = useCallback(() => {
    const dragged = gesture.current.dragged;
    gesture.current.dragged = false;
    return dragged;
  }, []);

  return { x, y, zoom, flyTo, zoomBy, panBy, consumeDrag, bind };
}
