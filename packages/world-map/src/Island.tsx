import { memo } from 'react';
import type { DomainPalette, IslandScene, ScenePart } from '@techverse/domain-contracts';
import {
  cliffPath,
  closedPath,
  frontEdge,
  landOutline,
  partCentre,
  partTop,
  poly,
  project,
  shade,
  sortParts,
  TILE,
  type Point,
} from './iso';
import { ScenePartView } from './parts';

export interface IslandGeometry {
  top: string;
  accent: string;
  cliff: string;
  strata: string;
  rim: string;
  front: Point[];
  /** Bounding box in island-local screen pixels. */
  bounds: { x: number; y: number; width: number; height: number };
  /** Half-width of the landmass. */
  radius: number;
  depth: number;
  /** Where to pin a marker above each building site. */
  anchors: Record<string, Point>;
  parts: ScenePart[];
}

const cache = new WeakMap<IslandScene, IslandGeometry>();

/** Everything derived from a scene. Computed once per scene and memoised. */
export function islandGeometry(scene: IslandScene): IslandGeometry {
  const cached = cache.get(scene);
  if (cached) return cached;

  const outline = landOutline(scene.base).map(([x, y]) => project(x, y));
  const front = frontEdge(outline);
  const depth = scene.base.style === 'cloud' ? 46 : (scene.base.depth ?? scene.base.radius * 0.85) * TILE;
  const xs = outline.map(([x]) => x);
  const ys = outline.map(([, y]) => y);

  let topY = Math.min(...ys);
  const anchors: Record<string, Point> = {};
  for (const part of scene.parts) {
    const [cx, cy] = partCentre(part);
    const [x, y] = project(cx, cy, partTop(part));
    topY = Math.min(topY, y);
    if (part.site && (!anchors[part.site] || y < anchors[part.site][1])) anchors[part.site] = [x, y];
  }

  const minX = Math.min(...xs) - 60;
  const maxX = Math.max(...xs) + 60;
  const minY = topY - 50;
  const maxY = Math.max(...ys) + depth + 80;
  const lastIndex = front.length - 1;

  const geometry: IslandGeometry = {
    top: closedPath(outline),
    accent: closedPath(outline.map(([x, y]) => [x * 0.72 - 10, y * 0.72 - 6] as const)),
    cliff: cliffPath(front, depth),
    strata: poly(...front.map(([x, y], i) => [x, y + depth * 0.2 * Math.pow(Math.sin((Math.PI * i) / lastIndex), 0.72)] as const)),
    rim: poly(...front),
    front,
    bounds: { x: minX, y: minY, width: maxX - minX, height: maxY - minY },
    radius: (Math.max(...xs) - Math.min(...xs)) / 2,
    depth,
    anchors,
    parts: sortParts(scene.parts),
  };
  cache.set(scene, geometry);
  return geometry;
}

export type SiteTone = 'open' | 'planned' | 'completed';

export interface IslandArtProps {
  scene: IslandScene;
  palette: DomainPalette;
  /** Building sites respond to the pointer only while the island is focused. */
  interactive: boolean;
  hoveredSite: string | null;
  siteTone: (site: string) => SiteTone | undefined;
  onSiteHover: (site: string | null) => void;
  onSiteSelect: (site: string) => void;
}

/** The illustration of one territory: landmass, buildings and decoration. */
export const IslandArt = memo(function IslandArt({
  scene,
  palette,
  interactive,
  hoveredSite,
  siteTone,
  onSiteHover,
  onSiteSelect,
}: IslandArtProps) {
  const geometry = islandGeometry(scene);
  const { bounds, front, depth } = geometry;
  const { base } = scene;
  const seaY = Math.max(...front.map(([, y]) => y)) + depth + 12;

  return (
    <svg
      className="tv-island-art"
      width={bounds.width}
      height={bounds.height}
      viewBox={`${bounds.x} ${bounds.y} ${bounds.width} ${bounds.height}`}
      style={{ left: bounds.x, top: bounds.y }}
      aria-hidden="true"
    >
      {/* Light the island casts on the sea below it. */}
      <ellipse cx={0} cy={seaY} rx={geometry.radius * 0.72} ry={geometry.radius * 0.17} fill={palette.glow} opacity={0.07} />
      <ellipse cx={0} cy={seaY} rx={geometry.radius * 0.46} ry={geometry.radius * 0.1} fill={palette.glow} opacity={0.11} />
      <ellipse cx={0} cy={seaY} rx={geometry.radius * 0.22} ry={geometry.radius * 0.045} fill={palette.glow} opacity={0.16} />

      {base.style === 'rock' ? (
        <>
          <path d={geometry.cliff} fill={base.side} />
          <path d={geometry.cliff} fill="url(#tv-fade-down)" />
          <polyline points={geometry.strata} fill="none" stroke={shade(base.side, 0.3)} strokeWidth={1.4} opacity={0.4} />
        </>
      ) : (
        <>
          {front
            .filter((_, index) => index % 2 === 0)
            .map(([x, y], index) => (
              <circle key={`b${index}`} cx={x} cy={y + 20} r={24 + ((index * 37) % 16)} fill={shade(base.side, -0.25)} />
            ))}
          {front
            .filter((_, index) => index % 3 === 1)
            .map(([x, y], index) => (
              <circle key={`f${index}`} cx={x} cy={y + 6} r={22 + ((index * 53) % 18)} fill={base.side} />
            ))}
        </>
      )}

      <path d={geometry.top} fill={base.top} />
      <path d={geometry.accent} fill={base.topAccent} opacity={0.6} />
      <polyline points={geometry.rim} fill="none" stroke={shade(base.top, 0.4)} strokeWidth={2} strokeLinejoin="round" opacity={0.55} />

      {geometry.parts.map((part, index) => {
        if (!part.site) {
          return (
            <g key={index}>
              <ScenePartView part={part} />
            </g>
          );
        }
        const site = part.site;
        const tone = siteTone(site);
        const className = [
          'tv-site',
          tone ? `tv-site--${tone}` : '',
          interactive ? 'tv-site--live' : '',
          interactive && hoveredSite === site ? 'tv-site--hover' : '',
        ]
          .filter(Boolean)
          .join(' ');
        return (
          <g
            key={index}
            className={className}
            onPointerEnter={interactive ? () => onSiteHover(site) : undefined}
            onPointerLeave={interactive ? () => onSiteHover(null) : undefined}
            onClick={
              interactive
                ? (event) => {
                    event.stopPropagation();
                    onSiteSelect(site);
                  }
                : undefined
            }
          >
            <ScenePartView part={part} />
          </g>
        );
      })}
    </svg>
  );
});
