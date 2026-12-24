import {
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type Ref,
} from 'react';
import { motion, useMotionTemplate, useTransform } from 'motion/react';
import type { Bridge, Building, District, DomainManifest } from '@techverse/domain-contracts';
import { L, useT } from '@techverse/i18n';
import { Bridges, bridgeShape, type BridgeShape, type BridgeView } from './Bridges';
import { layoutCallouts, type Callout } from './callouts';
import { frame, NO_INSETS, useCamera, type Insets, type Rect, type Size } from './camera';
import { IslandArt, islandGeometry, type IslandGeometry, type SiteTone } from './Island';

/** World size in world pixels. Domain `map` positions are placed inside it. */
export const WORLD: Size = { width: 3600, height: 2000 };
const BACKDROP_MARGIN = { x: 1600, y: 1100 };
const MAX_ZOOM = 2.4;
/** Islands are authored at 24px per grid unit and drawn a little larger on the map. */
const ISLAND_SCALE = 1.2;
/** Space kept beside a focused island for its building labels, in screen px. */
const CALLOUT = { width: 214, gap: 30, row: 50, minViewport: 880 };

const TEXT = {
  live: L('Live', 'Đang mở'),
  foundation: L('Foundation', 'Nền móng'),
  planned: L('Planned', 'Sắp xây'),
  completed: L('Completed', 'Hoàn thành'),
  bridge: L('Bridge between {a} and {b}', 'Cầu nối giữa {a} và {b}'),
  map: L('World map. Drag to pan, scroll to zoom, select an island to explore.', 'Bản đồ thế giới. Kéo để di chuyển, cuộn để thu phóng, chọn một hòn đảo để khám phá.'),
  step: L('Mission step {n}', 'Bước nhiệm vụ {n}'),
};

export interface MissionRoute {
  /** Domains in visiting order; a domain may appear more than once. */
  domainIds: string[];
  /** Whether the step at the same index is done. */
  done: boolean[];
}

export interface WorldMapHandle {
  zoomIn(): void;
  zoomOut(): void;
  reset(): void;
}

export interface WorldMapProps {
  domains: readonly DomainManifest[];
  bridges: readonly Bridge[];
  focusedDomainId: string | null;
  selectedBridgeId: string | null;
  /** Mastery per domain, 0..1. */
  progress: Readonly<Record<string, number>>;
  buildingTone: (domainId: string, building: Building) => SiteTone;
  missionRoute?: MissionRoute | null;
  /** Screen space covered by overlays; the focused island is framed in what is left. */
  insets?: Partial<Insets>;
  reducedMotion: boolean;
  /** Stops all rendering work while something covers the map. */
  hidden?: boolean;
  onSelectDomain: (domainId: string | null) => void;
  onEnterBuilding: (domainId: string, buildingId: string) => void;
  onSelectBridge: (bridgeId: string | null) => void;
  ref?: Ref<WorldMapHandle>;
}

interface Placed {
  domain: DomainManifest;
  geometry: IslandGeometry;
  scale: number;
  /** Where the camera should look to show the whole island. */
  focus: Rect;
  plateY: number;
  sites: Map<string, { building: Building; district: District }>;
}

function place(domain: DomainManifest): Placed {
  const geometry = islandGeometry(domain.scene);
  const scale = (domain.map.scale ?? 1) * ISLAND_SCALE;
  const { bounds } = geometry;
  const sites = new Map<string, { building: Building; district: District }>();
  for (const district of domain.districts) {
    for (const building of district.buildings) sites.set(building.site, { building, district });
  }
  // Frame the part worth looking at: the buildings and the top of the cliff.
  const top = bounds.y - 50;
  const bottom = Math.max(...geometry.front.map(([, y]) => y)) + geometry.depth * 0.4;
  return {
    domain,
    geometry,
    scale,
    focus: {
      x: domain.map.x + bounds.x * scale,
      y: domain.map.y + top * scale,
      width: bounds.width * scale,
      height: (bottom - top) * scale,
    },
    plateY: domain.map.y + (bounds.y + 6) * scale,
    sites,
  };
}

/** Star positions from a fixed seed: the sky is the same on every visit. */
function starField(count: number) {
  let seed = 20260115;
  const next = () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };
  return Array.from({ length: count }, () => ({
    x: Math.round(next() * (WORLD.width + BACKDROP_MARGIN.x * 2)),
    y: Math.round(next() * (WORLD.height + BACKDROP_MARGIN.y * 2)),
    r: 0.6 + next() * 1.5,
    o: 0.25 + next() * 0.6,
  }));
}

const STARS = starField(260);
const CLOUDS = [
  { x: 180, y: 720, w: 520, delay: 0, front: false },
  { x: 2360, y: 700, w: 600, delay: -30, front: false },
  { x: 1500, y: 1420, w: 460, delay: -55, front: false },
  { x: 2960, y: 1500, w: 520, delay: -12, front: true },
  { x: 700, y: 1230, w: 440, delay: -70, front: true },
  { x: 1240, y: 60, w: 420, delay: -42, front: true },
];

function ProgressRing({ value, color }: { value: number; color: string }) {
  const radius = 11;
  const length = 2 * Math.PI * radius;
  return (
    <svg className="tv-ring" width={30} height={30} viewBox="0 0 30 30" aria-hidden="true">
      <circle cx={15} cy={15} r={radius} fill="none" stroke="rgba(255,255,255,0.16)" strokeWidth={3} />
      <circle
        cx={15}
        cy={15}
        r={radius}
        fill="none"
        stroke={color}
        strokeWidth={3}
        strokeLinecap="round"
        strokeDasharray={`${length * Math.min(1, Math.max(0, value))} ${length}`}
        transform="rotate(-90 15 15)"
      />
      <circle cx={15} cy={15} r={4} fill={color} />
    </svg>
  );
}

function MarkerGlyph({ tone }: { tone: SiteTone }) {
  if (tone === 'completed') {
    return (
      <svg width={14} height={14} viewBox="0 0 14 14" aria-hidden="true">
        <path d="M2.5 7.4l3 3 6-6.4" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    );
  }
  if (tone === 'planned') {
    return (
      <svg width={14} height={14} viewBox="0 0 14 14" aria-hidden="true">
        <path d="M2 12V5l5-3 5 3v7M2 8.5h10M5 12V8.5M9 12V8.5" fill="none" stroke="currentColor" strokeWidth={1.4} strokeLinejoin="round" strokeDasharray="2 1.6" />
      </svg>
    );
  }
  return (
    <svg width={14} height={14} viewBox="0 0 14 14" aria-hidden="true">
      <path d="M3 12.5V3.2L9.6 1.5v11M9.6 3.2H11v9.3M7.4 7.4v.2" fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/**
 * The world: every territory as an isometric island on a twilight sea, joined
 * by bridges. Selecting an island flies the camera in and brings its buildings
 * to life; nothing decorative is clickable.
 */
export function WorldMap({
  domains,
  bridges,
  focusedDomainId,
  selectedBridgeId,
  progress,
  buildingTone,
  missionRoute,
  insets,
  reducedMotion,
  hidden = false,
  onSelectDomain,
  onEnterBuilding,
  onSelectBridge,
  ref,
}: WorldMapProps) {
  const t = useT();
  const viewportRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<Size>({ width: 0, height: 0 });
  const [hoveredDomain, setHoveredDomain] = useState<string | null>(null);
  const [hoveredSite, setHoveredSite] = useState<string | null>(null);
  const [hoveredBridge, setHoveredBridge] = useState<string | null>(null);

  const placed = useMemo(
    () => [...domains].sort((a, b) => a.map.y - b.map.y).map(place),
    [domains],
  );
  const byId = useMemo(() => new Map(placed.map((entry) => [entry.domain.id, entry])), [placed]);
  const focused = focusedDomainId ? byId.get(focusedDomainId) : undefined;

  const fitZoom = size.width > 0 ? Math.min(size.width / WORLD.width, size.height / WORLD.height) : 0.4;
  const minZoom = Math.max(0.14, Math.min(0.3, fitZoom * 0.8));
  const { x, y, zoom, flyTo, zoomBy, panBy, consumeDrag, bind } = useCamera({
    viewportRef,
    world: WORLD,
    minZoom,
    maxZoom: MAX_ZOOM,
    reducedMotion,
  });

  useEffect(() => {
    const element = viewportRef.current;
    if (!element) return;
    const measure = () => setSize({ width: element.clientWidth, height: element.clientHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const inset: Insets = useMemo(() => ({ ...NO_INSETS, ...insets }), [insets]);
  const overview = useCallback(
    () => frame(size, { x: 0, y: 0, ...WORLD }, { top: 76, right: 16, bottom: 28, left: 16 }, 0.3, 1.1),
    [size],
  );

  // Where the camera rests on the selected island. On a wide viewport, room is
  // kept on both sides for the building callouts.
  const focusRect = focused?.focus;
  const wide = size.width - inset.left - inset.right >= CALLOUT.minViewport;
  const focusCamera = useMemo(() => {
    if (!focusRect || size.width === 0) return null;
    const side = wide ? CALLOUT.width + CALLOUT.gap : 0;
    return frame(
      size,
      focusRect,
      { top: 84 + inset.top, right: 20 + inset.right + side, bottom: 24 + inset.bottom, left: 20 + inset.left + side },
      minZoom,
      2,
    );
  }, [focusRect, inset, minZoom, size, wide]);

  // Fly to the selected island, or back out to the whole world.
  const settled = useRef(false);
  useEffect(() => {
    if (size.width === 0) return;
    flyTo(focusCamera ?? overview(), !settled.current);
    settled.current = true;
  }, [flyTo, focusCamera, overview, size.width]);

  // Label slots beside the island, in screen px relative to its centre.
  const callouts = useMemo(() => {
    const slots = new Map<string, Callout>();
    if (!focused || !focusCamera || !wide) return slots;
    const unit = focused.scale * focusCamera.zoom;
    const { bounds, anchors } = focused.geometry;
    const points = [...focused.sites.keys()].flatMap((site) => {
      const anchor = anchors[site];
      return anchor ? [{ id: site, x: anchor[0] * unit, y: anchor[1] * unit }] : [];
    });
    const laid = layoutCallouts(points, {
      left: bounds.x * unit - CALLOUT.gap,
      right: (bounds.x + bounds.width) * unit + CALLOUT.gap,
      top: (focused.focus.y - focused.domain.map.y) * focusCamera.zoom + 28,
      bottom: (focused.focus.y + focused.focus.height - focused.domain.map.y) * focusCamera.zoom - 28,
      rowHeight: CALLOUT.row,
    });
    for (const slot of laid) slots.set(slot.id, slot);
    return slots;
  }, [focusCamera, focused, wide]);

  useImperativeHandle(
    ref,
    () => ({
      zoomIn: () => zoomBy(1.4),
      zoomOut: () => zoomBy(1 / 1.4),
      reset: () => {
        onSelectDomain(null);
        flyTo(overview());
      },
    }),
    [flyTo, onSelectDomain, overview, zoomBy],
  );

  const transform = useMotionTemplate`translate3d(${x}px, ${y}px, 0) scale(${zoom})`;
  // Labels keep a constant screen size; far out they are allowed to shrink a little.
  const labelScale = useTransform(zoom, (value) => Math.min(1 / value, 2.6));

  const bridgeViews = useMemo<BridgeView[]>(() => {
    const routePairs = new Set<string>();
    if (missionRoute) {
      for (let i = 1; i < missionRoute.domainIds.length; i++) {
        routePairs.add([missionRoute.domainIds[i - 1], missionRoute.domainIds[i]].sort().join('~'));
      }
    }
    return bridges.flatMap((bridge) => {
      const from = byId.get(bridge.from.id);
      const to = byId.get(bridge.to.id);
      if (!from || !to) return [];
      const end = (entry: Placed) => ({
        x: entry.domain.map.x,
        y: entry.domain.map.y,
        radius: entry.geometry.radius * entry.scale,
        color: entry.domain.palette.primary,
      });
      const touchesFocus = focusedDomainId === bridge.from.id || focusedDomainId === bridge.to.id;
      const state: BridgeView['state'] =
        selectedBridgeId === bridge.id || hoveredBridge === bridge.id
          ? 'active'
          : routePairs.has(bridge.id)
            ? 'route'
            : focusedDomainId && !touchesFocus
              ? 'dim'
              : 'idle';
      return [
        {
          shape: bridgeShape(bridge.id, end(from), end(to)),
          fromColor: from.domain.palette.primary,
          toColor: to.domain.palette.primary,
          state,
        },
      ];
    });
  }, [bridges, byId, focusedDomainId, hoveredBridge, missionRoute, selectedBridgeId]);

  // Mission legs between islands that share no bridge are drawn as dotted flight paths.
  const flights = useMemo<BridgeShape[]>(() => {
    if (!missionRoute) return [];
    const bridged = new Set(bridges.map((bridge) => bridge.id));
    const legs: BridgeShape[] = [];
    for (let i = 1; i < missionRoute.domainIds.length; i++) {
      const [a, b] = [byId.get(missionRoute.domainIds[i - 1]), byId.get(missionRoute.domainIds[i])];
      if (!a || !b || a === b) continue;
      const id = [a.domain.id, b.domain.id].sort().join('~');
      if (bridged.has(id) || legs.some((leg) => leg.id === `flight-${id}`)) continue;
      legs.push(
        bridgeShape(
          `flight-${id}`,
          { x: a.domain.map.x, y: a.domain.map.y, radius: a.geometry.radius * a.scale, color: '' },
          { x: b.domain.map.x, y: b.domain.map.y, radius: b.geometry.radius * b.scale, color: '' },
          0.22,
        ),
      );
    }
    return legs;
  }, [bridges, byId, missionRoute]);

  const missionSteps = useMemo(() => {
    const steps = new Map<string, { index: number; done: boolean }[]>();
    missionRoute?.domainIds.forEach((domainId, index) => {
      const list = steps.get(domainId) ?? [];
      list.push({ index, done: missionRoute.done[index] ?? false });
      steps.set(domainId, list);
    });
    return steps;
  }, [missionRoute]);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.target !== event.currentTarget) return;
    const step = 90;
    const actions: Record<string, () => void> = {
      ArrowLeft: () => panBy(step, 0),
      ArrowRight: () => panBy(-step, 0),
      ArrowUp: () => panBy(0, step),
      ArrowDown: () => panBy(0, -step),
      '+': () => zoomBy(1.3),
      '=': () => zoomBy(1.3),
      '-': () => zoomBy(1 / 1.3),
      '0': () => flyTo(overview()),
    };
    const action = actions[event.key];
    if (action) {
      event.preventDefault();
      action();
    }
  };

  const selectSite = useCallback(
    (domainId: string, site: string) => {
      const entry = byId.get(domainId)?.sites.get(site);
      if (entry) onEnterBuilding(domainId, entry.building.id);
    },
    [byId, onEnterBuilding],
  );

  return (
    <div
      ref={viewportRef}
      className={`tv-viewport${reducedMotion ? ' tv-reduced' : ''}${hidden ? ' tv-hidden' : ''}`}
      tabIndex={0}
      role="application"
      aria-label={t(TEXT.map)}
      onKeyDown={onKeyDown}
      onClickCapture={(event) => {
        // The click that ends a drag is not a selection.
        if (consumeDrag()) event.stopPropagation();
      }}
      onClick={() => {
        if (selectedBridgeId) onSelectBridge(null);
        else if (focusedDomainId) onSelectDomain(null);
      }}
      {...bind}
    >
      <motion.div
        className="tv-world"
        style={{ transform, width: WORLD.width, height: WORLD.height }}
      >
        <svg
          className="tv-backdrop"
          width={WORLD.width + BACKDROP_MARGIN.x * 2}
          height={WORLD.height + BACKDROP_MARGIN.y * 2}
          style={{ left: -BACKDROP_MARGIN.x, top: -BACKDROP_MARGIN.y }}
          aria-hidden="true"
        >
          <defs>
            <linearGradient id="tv-round-shade" x1="0" y1="0" x2="1" y2="0">
              <stop offset="0" stopColor="#ffffff" stopOpacity="0.24" />
              <stop offset="0.42" stopColor="#ffffff" stopOpacity="0" />
              <stop offset="0.58" stopColor="#0b0d2a" stopOpacity="0" />
              <stop offset="1" stopColor="#0b0d2a" stopOpacity="0.46" />
            </linearGradient>
            <linearGradient id="tv-fade-down" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor="#070920" stopOpacity="0" />
              <stop offset="1" stopColor="#070920" stopOpacity="0.82" />
            </linearGradient>
            <linearGradient id="tv-pier" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor="#3a4180" stopOpacity="0.9" />
              <stop offset="1" stopColor="#3a4180" stopOpacity="0" />
            </linearGradient>
            <radialGradient id="tv-sea-light" cx="0.5" cy="0.5" r="0.5">
              <stop offset="0" stopColor="#5b6cff" stopOpacity="0.22" />
              <stop offset="0.6" stopColor="#3a3f9c" stopOpacity="0.08" />
              <stop offset="1" stopColor="#3a3f9c" stopOpacity="0" />
            </radialGradient>
            <pattern id="tv-waves" width="150" height="76" patternUnits="userSpaceOnUse">
              <path d="M0 22 Q19 14 38 22 T76 22" fill="none" stroke="#9aa6ff" strokeOpacity="0.09" strokeWidth="1.4" />
              <path d="M74 60 Q93 52 112 60 T150 60" fill="none" stroke="#9aa6ff" strokeOpacity="0.06" strokeWidth="1.4" />
            </pattern>
          </defs>
          <rect width="100%" height="100%" fill="url(#tv-waves)" />
          <ellipse
            cx={BACKDROP_MARGIN.x + WORLD.width / 2}
            cy={BACKDROP_MARGIN.y + WORLD.height / 2}
            rx={WORLD.width * 0.72}
            ry={WORLD.height * 0.7}
            fill="url(#tv-sea-light)"
          />
          {STARS.map((star, index) => (
            <circle key={index} cx={star.x} cy={star.y} r={star.r} fill="#dfe4ff" opacity={star.o} />
          ))}
        </svg>

        {CLOUDS.filter((cloud) => !cloud.front).map((cloud, index) => (
          <div key={index} className="tv-cloud" style={{ left: cloud.x, top: cloud.y, width: cloud.w, animationDelay: `${cloud.delay}s` }} />
        ))}

        <Bridges
          width={WORLD.width}
          height={WORLD.height}
          bridges={bridgeViews}
          flights={flights}
          onHover={setHoveredBridge}
          onSelect={onSelectBridge}
        />

        {placed.map((entry, index) => {
          const { domain } = entry;
          const isFocused = focusedDomainId === domain.id;
          const isHover = hoveredDomain === domain.id && !isFocused;
          const state = [
            'tv-island',
            isFocused ? 'is-focused' : '',
            focusedDomainId && !isFocused ? 'is-dim' : '',
            isHover ? 'is-hover' : '',
            // Seen from afar every live island moves; once one is focused, the dimmed rest hold still.
            isFocused || isHover || (domain.status === 'live' && !focusedDomainId) ? 'is-animated' : '',
          ]
            .filter(Boolean)
            .join(' ');
          return (
            <div
              key={domain.id}
              className={state}
              style={{ left: domain.map.x, top: domain.map.y, '--tv-scale': entry.scale } as CSSProperties}
              onPointerEnter={() => setHoveredDomain(domain.id)}
              onPointerLeave={() => setHoveredDomain((current) => (current === domain.id ? null : current))}
              onClick={(event) => {
                event.stopPropagation();
                if (!isFocused) onSelectDomain(domain.id);
              }}
            >
              <div className="tv-island-lift">
                <div className="tv-island-bob" style={{ animationDelay: `${-index * 1.7}s` }}>
                  <IslandArt
                    scene={domain.scene}
                    palette={domain.palette}
                    interactive={isFocused}
                    hoveredSite={isFocused ? hoveredSite : null}
                    siteTone={(site) => {
                      const found = entry.sites.get(site);
                      return found ? buildingTone(domain.id, found.building) : undefined;
                    }}
                    onSiteHover={setHoveredSite}
                    onSiteSelect={(site) => selectSite(domain.id, site)}
                  />
                </div>
              </div>
            </div>
          );
        })}

        {CLOUDS.filter((cloud) => cloud.front).map((cloud, index) => (
          <div key={index} className="tv-cloud tv-cloud--front" style={{ left: cloud.x, top: cloud.y, width: cloud.w, animationDelay: `${cloud.delay}s` }} />
        ))}

        <motion.div className="tv-labels" style={{ '--tv-label-scale': labelScale } as unknown as CSSProperties}>
          {bridgeViews.map(({ shape, state }) => {
            const bridge = bridges.find((candidate) => candidate.id === shape.id);
            if (!bridge) return null;
            return (
              <button
                key={shape.id}
                type="button"
                className={`tv-bridge-node tv-bridge-node--${state}`}
                style={{ left: shape.mid[0], top: shape.mid[1] }}
                aria-label={t(TEXT.bridge, { a: t(bridge.from.name), b: t(bridge.to.name) })}
                aria-pressed={selectedBridgeId === shape.id}
                onPointerEnter={() => setHoveredBridge(shape.id)}
                onPointerLeave={() => setHoveredBridge(null)}
                onClick={(event) => {
                  event.stopPropagation();
                  onSelectBridge(selectedBridgeId === shape.id ? null : shape.id);
                }}
              />
            );
          })}

          {placed.map((entry) => {
            const { domain } = entry;
            const isFocused = focusedDomainId === domain.id;
            const value = progress[domain.id] ?? 0;
            const steps = missionSteps.get(domain.id) ?? [];
            return (
              <button
                key={domain.id}
                type="button"
                className={`tv-plate${isFocused ? ' is-focused' : ''}${focusedDomainId && !isFocused ? ' is-dim' : ''}`}
                style={{ left: domain.map.x, top: entry.plateY, '--tv-color': domain.palette.primary } as CSSProperties}
                aria-pressed={isFocused}
                onPointerEnter={() => setHoveredDomain(domain.id)}
                onPointerLeave={() => setHoveredDomain((current) => (current === domain.id ? null : current))}
                onClick={(event) => {
                  event.stopPropagation();
                  onSelectDomain(isFocused ? null : domain.id);
                }}
              >
                <ProgressRing value={value} color={domain.palette.primary} />
                <span className="tv-plate-text">
                  <span className="tv-plate-name">{t(domain.name)}</span>
                  <span className="tv-plate-meta">
                    {t(domain.status === 'live' ? TEXT.live : TEXT.foundation)} · {Math.round(value * 100)}%
                  </span>
                </span>
                {steps.map((step) => (
                  <span key={step.index} className={`tv-step${step.done ? ' is-done' : ''}`} title={t(TEXT.step, { n: step.index + 1 })}>
                    {step.index + 1}
                  </span>
                ))}
              </button>
            );
          })}

          {focused &&
            [...focused.sites.entries()].map(([site, { building, district }]) => {
              const anchor = focused.geometry.anchors[site];
              if (!anchor) return null;
              const tone = buildingTone(focused.domain.id, building);
              const slot = callouts.get(site);
              const unit = focusCamera ? focused.scale * focusCamera.zoom : 1;
              // Offset from the building to its label, in screen px.
              const dx = slot ? slot.x - anchor[0] * unit : 0;
              const dy = slot ? slot.y - anchor[1] * unit : 0;
              const knee = slot ? dx - Math.sign(dx) * 16 : 0;
              return (
                <div
                  key={site}
                  className={`tv-callout tv-callout--${tone}${hoveredSite === site ? ' is-hover' : ''}`}
                  style={
                    {
                      left: focused.domain.map.x + anchor[0] * focused.scale,
                      top: focused.domain.map.y + anchor[1] * focused.scale,
                      '--tv-color': focused.domain.palette.primary,
                    } as CSSProperties
                  }
                >
                  {slot && (
                    <svg className="tv-callout-line" width={1} height={1} aria-hidden="true">
                      <polyline points={`0,0 ${knee},${dy} ${dx},${dy}`} />
                      <circle r={3.2} />
                    </svg>
                  )}
                  <button
                    type="button"
                    className={`tv-marker tv-marker--${tone} tv-marker--${slot ? slot.side : 'pin'}${hoveredSite === site ? ' is-hover' : ''}`}
                    style={slot ? { left: dx, top: dy } : undefined}
                    aria-label={slot ? undefined : `${t(building.name)} · ${t(district.name)}`}
                    onPointerEnter={() => setHoveredSite(site)}
                    onPointerLeave={() => setHoveredSite(null)}
                    onFocus={() => setHoveredSite(site)}
                    onBlur={() => setHoveredSite(null)}
                    onClick={(event) => {
                      event.stopPropagation();
                      onEnterBuilding(focused.domain.id, building.id);
                    }}
                  >
                    <span className="tv-marker-icon">
                      <MarkerGlyph tone={tone} />
                    </span>
                    <span className="tv-marker-text">
                      <span className="tv-marker-district">{t(district.name)}</span>
                      <span className="tv-marker-name">{t(building.name)}</span>
                      {tone !== 'open' && <span className="tv-marker-tag">{t(tone === 'planned' ? TEXT.planned : TEXT.completed)}</span>}
                    </span>
                  </button>
                </div>
              );
            })}
        </motion.div>
      </motion.div>
      <div className="tv-vignette" />
    </div>
  );
}
