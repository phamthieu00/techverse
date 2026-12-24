import type { ReactNode } from 'react';
import type {
  BoxPart,
  CylinderPart,
  LatticePart,
  MastPart,
  ScenePart,
  StackPart,
} from '@techverse/domain-contracts';
import { ELLIPSE_RX, poly, project, RISE, shade, TILE, type Point } from './iso';

/** Warm light in a lit window, and the dark of an unlit one. */
const LIT = '#ffd98a';
const UNLIT = '#161b3d';

const r1 = (value: number) => Math.round(value * 10) / 10;

/** The three visible faces of an axis-aligned block. */
function blockFaces(x: number, y: number, z: number, w: number, d: number, h: number, color: string, key?: string) {
  const top = z + h;
  const [A1, B1, C1, D1] = [project(x, y, top), project(x + w, y, top), project(x + w, y + d, top), project(x, y + d, top)];
  const [B0, C0, D0] = [project(x + w, y, z), project(x + w, y + d, z), project(x, y + d, z)];
  return (
    <g key={key}>
      <polygon points={poly(D0, C0, C1, D1)} fill={color} />
      <polygon points={poly(C0, B0, B1, C1)} fill={shade(color, -0.3)} />
      <polygon points={poly(A1, B1, C1, D1)} fill={shade(color, 0.16)} />
    </g>
  );
}

function Box({ part }: { part: BoxPart }) {
  const [x, y] = part.at;
  const z = part.z ?? 0;
  const [w, d, h] = part.size;
  const top = z + h;
  // Points on the two visible walls: u runs along the wall, v runs up.
  const left = (u: number, v: number) => project(x + w * u, y + d, z + h * v);
  const right = (u: number, v: number) => project(x + w, y + d - d * u, z + h * v);
  const quad = (face: (u: number, v: number) => Point, u0: number, u1: number, v0: number, v1: number) =>
    poly(face(u0, v0), face(u1, v0), face(u1, v1), face(u0, v1));

  const details: ReactNode[] = [];
  if (part.windows) {
    const { rows, cols, color = LIT } = part.windows;
    const seed = Math.abs(Math.round(x * 3 + y * 7 + w));
    const grid = (face: (u: number, v: number) => Point, count: number, offset: number, name: string) => {
      for (let row = 0; row < rows; row++) {
        for (let col = 0; col < count; col++) {
          const lit = (row * 5 + col * 3 + seed + offset) % 4 !== 0;
          details.push(
            <polygon
              key={`${name}${row}-${col}`}
              points={quad(
                face,
                (col + 0.24) / count,
                (col + 0.76) / count,
                0.16 + ((row + 0.2) * 0.74) / rows,
                0.16 + ((row + 0.8) * 0.74) / rows,
              )}
              fill={lit ? color : UNLIT}
              opacity={lit ? 0.95 : 0.75}
            />,
          );
        }
      }
    };
    grid(left, cols, 0, 'l');
    grid(right, Math.max(1, Math.round((cols * d) / w)), 2, 'r');
  }
  if (part.door) {
    const doorHeight = Math.min(0.5, 0.75 / h);
    details.push(<polygon key="door" points={quad(left, 0.4, 0.6, 0, doorHeight)} fill="#0a0d24" />);
    details.push(<polygon key="door-light" points={quad(left, 0.44, 0.56, 0, doorHeight * 0.82)} fill={LIT} opacity={0.55} />);
  }
  if (part.screen) {
    details.push(<polygon key="screen" points={quad(left, 0.1, 0.9, 0.2, 0.86)} fill="#050b1c" />);
    [0.72, 0.58, 0.44].forEach((v, index) => {
      const [x1, y1] = left(0.18, v);
      const [x2, y2] = left(0.18 + [0.42, 0.56, 0.3][index], v);
      details.push(
        <line key={`line${index}`} x1={r1(x1)} y1={r1(y1)} x2={r1(x2)} y2={r1(y2)} stroke={part.screen} strokeWidth={1.6} opacity={0.9} />,
      );
    });
    const [cx, cy] = left(0.2, 0.3);
    details.push(<rect key="cursor" className="tv-blink" x={r1(cx)} y={r1(cy - 3)} width={4} height={5} fill={part.screen} />);
  }

  let roof: ReactNode = null;
  if (part.roof) {
    const roofColor = part.roof.color ?? shade(part.color, 0.1);
    const [A1, B1, C1, D1] = [project(x, y, top), project(x + w, y, top), project(x + w, y + d, top), project(x, y + d, top)];
    if (part.roof.kind === 'hip') {
      const apex = project(x + w / 2, y + d / 2, top + (part.roof.height ?? Math.min(w, d) * 0.7));
      roof = (
        <>
          <polygon points={poly(A1, B1, apex)} fill={shade(roofColor, -0.45)} />
          <polygon points={poly(A1, D1, apex)} fill={shade(roofColor, -0.3)} />
          <polygon points={poly(D1, C1, apex)} fill={roofColor} />
          <polygon points={poly(C1, B1, apex)} fill={shade(roofColor, -0.3)} />
        </>
      );
    } else if (part.roof.kind === 'gable') {
      const rise = part.roof.height ?? Math.min(w, d) * 0.5;
      if (w >= d) {
        const [R0, R1] = [project(x, y + d / 2, top + rise), project(x + w, y + d / 2, top + rise)];
        roof = (
          <>
            <polygon points={poly(A1, B1, R1, R0)} fill={shade(roofColor, -0.4)} />
            <polygon points={poly(D1, C1, R1, R0)} fill={roofColor} />
            <polygon points={poly(C1, B1, R1)} fill={shade(part.color, -0.3)} />
          </>
        );
      } else {
        const [R0, R1] = [project(x + w / 2, y, top + rise), project(x + w / 2, y + d, top + rise)];
        roof = (
          <>
            <polygon points={poly(A1, D1, R1, R0)} fill={shade(roofColor, 0.1)} />
            <polygon points={poly(B1, C1, R1, R0)} fill={shade(roofColor, -0.3)} />
            <polygon points={poly(D1, C1, R1)} fill={part.color} />
          </>
        );
      }
    } else if (part.roof.kind === 'crenel') {
      const size = 0.3;
      const spots: [number, number][] = [];
      const along = (length: number) => Math.max(1, Math.round(length / 0.9));
      for (let i = 0; i <= along(w); i++) {
        const mx = x + ((w - size) * i) / along(w);
        spots.push([mx, y], [mx, y + d - size]);
      }
      for (let i = 1; i < along(d); i++) {
        const my = y + ((d - size) * i) / along(d);
        spots.push([x, my], [x + w - size, my]);
      }
      spots.sort((a, b) => a[0] + a[1] - (b[0] + b[1]));
      roof = <>{spots.map(([mx, my], index) => blockFaces(mx, my, top, size, size, 0.32, roofColor, `m${index}`))}</>;
    } else {
      const [cx, cy] = project(x + w / 2, y + d / 2, top);
      const rx = (Math.min(w, d) / 2) * ELLIPSE_RX * 0.94;
      const ry = rx / 2;
      const dome = (part.roof.height ?? Math.min(w, d) * 0.55) * RISE + ry;
      const path = `M${r1(cx - rx)} ${r1(cy)} A${r1(rx)} ${r1(dome)} 0 0 1 ${r1(cx + rx)} ${r1(cy)} A${r1(rx)} ${r1(ry)} 0 0 1 ${r1(cx - rx)} ${r1(cy)} Z`;
      roof = (
        <>
          <path d={path} fill={roofColor} />
          <path d={path} fill="url(#tv-round-shade)" />
        </>
      );
    }
  }

  return (
    <>
      {blockFaces(x, y, z, w, d, h, part.color)}
      {details}
      {roof}
    </>
  );
}

function Cylinder({ part }: { part: CylinderPart }) {
  const z = part.z ?? 0;
  const [cx, bottom] = project(part.at[0], part.at[1], z);
  const top = bottom - part.h * RISE;
  const rx = part.r * ELLIPSE_RX;
  const ry = rx / 2;
  const body = `M${r1(cx - rx)} ${r1(top)} L${r1(cx - rx)} ${r1(bottom)} A${r1(rx)} ${r1(ry)} 0 0 0 ${r1(cx + rx)} ${r1(bottom)} L${r1(cx + rx)} ${r1(top)} A${r1(rx)} ${r1(ry)} 0 0 1 ${r1(cx - rx)} ${r1(top)} Z`;
  const bands = Array.from({ length: part.bands ?? 0 }, (_, index) => {
    const y = bottom - (part.h * RISE * (index + 1)) / ((part.bands ?? 0) + 1);
    return (
      <path
        key={index}
        d={`M${r1(cx - rx)} ${r1(y)} A${r1(rx)} ${r1(ry)} 0 0 0 ${r1(cx + rx)} ${r1(y)}`}
        fill="none"
        stroke={part.bandColor ?? shade(part.color, 0.3)}
        strokeWidth={1.6}
      />
    );
  });

  let cap: ReactNode = <ellipse cx={r1(cx)} cy={r1(top)} rx={r1(rx)} ry={r1(ry)} fill={shade(part.color, 0.2)} />;
  if (part.cap) {
    const capColor = part.cap.color ?? shade(part.color, 0.12);
    const height = (part.cap.height ?? part.r * 1.4) * RISE;
    const path =
      part.cap.kind === 'cone'
        ? `M${r1(cx - rx)} ${r1(top)} L${r1(cx)} ${r1(top - height)} L${r1(cx + rx)} ${r1(top)} A${r1(rx)} ${r1(ry)} 0 0 1 ${r1(cx - rx)} ${r1(top)} Z`
        : `M${r1(cx - rx)} ${r1(top)} A${r1(rx)} ${r1(height + ry)} 0 0 1 ${r1(cx + rx)} ${r1(top)} A${r1(rx)} ${r1(ry)} 0 0 1 ${r1(cx - rx)} ${r1(top)} Z`;
    cap = (
      <>
        <path d={path} fill={capColor} />
        <path d={path} fill="url(#tv-round-shade)" />
      </>
    );
  }

  return (
    <>
      <path d={body} fill={part.color} />
      <path d={body} fill="url(#tv-round-shade)" />
      {bands}
      {cap}
    </>
  );
}

function Mast({ part }: { part: MastPart }) {
  const z = part.z ?? 0;
  const [bx, by] = project(part.at[0], part.at[1], z);
  const ty = by - part.h * RISE;
  const spread = Math.min(8, part.h * 2.4);
  const segments = Math.max(2, Math.round(part.h * 1.4));
  let braces = '';
  for (let i = 0; i < segments; i++) {
    const [y0, y1] = [by + ((ty - by) * i) / segments, by + ((ty - by) * (i + 1)) / segments];
    const [s0, s1] = [spread * (1 - i / segments), spread * (1 - (i + 1) / segments)];
    braces += `M${r1(bx - s0)} ${r1(y0)} L${r1(bx + s1)} ${r1(y1)} M${r1(bx + s0)} ${r1(y0)} L${r1(bx - s1)} ${r1(y1)} `;
  }
  return (
    <>
      <path d={braces} stroke={shade(part.color, -0.25)} strokeWidth={0.8} fill="none" />
      <path d={`M${r1(bx - spread)} ${r1(by)} L${r1(bx)} ${r1(ty)} L${r1(bx + spread)} ${r1(by)}`} stroke={part.color} strokeWidth={1.7} fill="none" strokeLinejoin="round" />
      {part.signal && (
        <>
          {[0, 1, 2].map((ring) => (
            <ellipse
              key={ring}
              className="tv-signal"
              style={{ animationDelay: `${ring * 0.9}s` }}
              cx={r1(bx)}
              cy={r1(ty)}
              rx={11}
              ry={5.5}
              fill="none"
              stroke={part.signal}
              strokeWidth={1.2}
            />
          ))}
          <circle cx={r1(bx)} cy={r1(ty)} r={5.5} fill={part.signal} opacity={0.25} />
          <circle cx={r1(bx)} cy={r1(ty)} r={2.6} fill={part.signal} />
        </>
      )}
    </>
  );
}

function Stack({ part }: { part: StackPart }) {
  const boxes: ReactNode[] = [];
  // Painted back to front, bottom to top. Some columns are one container short.
  for (let sum = 0; sum <= part.cols + part.rows - 2; sum++) {
    for (let col = 0; col < part.cols; col++) {
      const row = sum - col;
      if (row < 0 || row >= part.rows) continue;
      const height = Math.max(1, part.levels - ((col * 7 + row * 3) % 3 === 0 ? 1 : 0));
      for (let level = 0; level < height; level++) {
        const color = part.colors[(col + row * 2 + level) % part.colors.length];
        boxes.push(
          blockFaces(part.at[0] + col * 1.05, part.at[1] + row * 0.55, level * 0.45, 1, 0.5, 0.43, color, `${col}-${row}-${level}`),
        );
      }
    }
  }
  return <>{boxes}</>;
}

function Lattice({ part }: { part: LatticePart }) {
  const z = part.z ?? 0;
  const widest = Math.max(...part.layers);
  const layers = part.layers.map((count, layer) =>
    Array.from({ length: count }, (_, node) =>
      project(
        part.at[0] + (part.layers.length === 1 ? 0.5 : layer / (part.layers.length - 1)) * part.width,
        part.at[1],
        z + part.height / 2 + (node - (count - 1) / 2) * (part.height / widest),
      ),
    ),
  );
  const links: ReactNode[] = [];
  layers.slice(0, -1).forEach((from, layer) => {
    from.forEach((a, i) => {
      layers[layer + 1].forEach((b, j) => {
        const active = (i + j + layer) % 3 === 0;
        links.push(
          <line
            key={`${layer}-${i}-${j}`}
            className={active ? 'tv-flow' : undefined}
            x1={r1(a[0])}
            y1={r1(a[1])}
            x2={r1(b[0])}
            y2={r1(b[1])}
            stroke={part.color}
            strokeWidth={active ? 1.1 : 0.6}
            strokeDasharray={active ? '3 5' : undefined}
            opacity={active ? 0.95 : 0.35}
          />,
        );
      });
    });
  });
  const [x0, y0] = project(part.at[0], part.at[1], 0);
  const [x1, y1] = project(part.at[0] + part.width, part.at[1], 0);
  return (
    <>
      <line x1={r1(x0)} y1={r1(y0)} x2={r1(x0)} y2={r1(y0 - (z + 0.2) * RISE)} stroke={shade(part.color, -0.5)} strokeWidth={1.5} />
      <line x1={r1(x1)} y1={r1(y1)} x2={r1(x1)} y2={r1(y1 - (z + 0.2) * RISE)} stroke={shade(part.color, -0.5)} strokeWidth={1.5} />
      {links}
      {layers.flat().map(([x, y], index) => (
        <g key={index}>
          <circle cx={r1(x)} cy={r1(y)} r={4.6} fill={part.color} opacity={0.22} />
          <circle cx={r1(x)} cy={r1(y)} r={2.4} fill={shade(part.color, 0.35)} />
        </g>
      ))}
    </>
  );
}

/** Draws one scene part. Pure: the same part always produces the same shapes. */
export function ScenePartView({ part }: { part: ScenePart }): ReactNode {
  switch (part.type) {
    case 'box':
      return <Box part={part} />;
    case 'cyl':
      return <Cylinder part={part} />;
    case 'mast':
      return <Mast part={part} />;
    case 'stack':
      return <Stack part={part} />;
    case 'lattice':
      return <Lattice part={part} />;
    case 'dish': {
      const [x, y] = project(part.at[0], part.at[1], part.z ?? 0);
      const s = part.size * TILE;
      return (
        <>
          <line x1={r1(x)} y1={r1(y)} x2={r1(x)} y2={r1(y - s * 0.55)} stroke={shade(part.color, -0.45)} strokeWidth={2.2} />
          <g transform={`rotate(-30 ${r1(x)} ${r1(y - s * 0.72)})`}>
            <ellipse cx={r1(x)} cy={r1(y - s * 0.72)} rx={r1(s * 0.5)} ry={r1(s * 0.3)} fill={part.color} />
            <ellipse cx={r1(x)} cy={r1(y - s * 0.75)} rx={r1(s * 0.4)} ry={r1(s * 0.2)} fill={shade(part.color, -0.3)} />
          </g>
          <line x1={r1(x)} y1={r1(y - s * 0.72)} x2={r1(x + s * 0.42)} y2={r1(y - s * 1.12)} stroke={shade(part.color, 0.3)} strokeWidth={1.2} />
        </>
      );
    }
    case 'tree': {
      const [x, y] = project(part.at[0], part.at[1]);
      const s = (part.size ?? 1) * TILE * 0.55;
      if (part.kind === 'crystal') {
        return (
          <>
            <polygon points={poly([x - s * 0.4, y - s * 0.5], [x, y - s * 2], [x, y])} fill={shade(part.color, 0.25)} />
            <polygon points={poly([x + s * 0.4, y - s * 0.5], [x, y - s * 2], [x, y])} fill={shade(part.color, -0.25)} />
            <polygon points={poly([x + s * 0.55, y], [x + s * 0.7, y - s * 0.9], [x + s * 0.9, y - s * 0.1])} fill={part.color} opacity={0.85} />
          </>
        );
      }
      const trunk = <rect x={r1(x - 1.2)} y={r1(y - s * 0.5)} width={2.4} height={r1(s * 0.5)} fill="#2a1f33" />;
      if (part.kind === 'round') {
        return (
          <>
            {trunk}
            <circle cx={r1(x)} cy={r1(y - s * 1.1)} r={r1(s * 0.72)} fill={shade(part.color, -0.22)} />
            <circle cx={r1(x - s * 0.18)} cy={r1(y - s * 1.25)} r={r1(s * 0.52)} fill={part.color} />
          </>
        );
      }
      return (
        <>
          {trunk}
          {[0, 1, 2].map((tier) => (
            <g key={tier}>
              <polygon
                points={poly([x - s * (0.7 - tier * 0.16), y - s * (0.35 + tier * 0.5)], [x, y - s * (1.25 + tier * 0.5)], [x, y - s * (0.35 + tier * 0.5)])}
                fill={part.color}
              />
              <polygon
                points={poly([x + s * (0.7 - tier * 0.16), y - s * (0.35 + tier * 0.5)], [x, y - s * (1.25 + tier * 0.5)], [x, y - s * (0.35 + tier * 0.5)])}
                fill={shade(part.color, -0.28)}
              />
            </g>
          ))}
        </>
      );
    }
    case 'rock': {
      const [x, y] = project(part.at[0], part.at[1]);
      const s = part.size * TILE * 0.6;
      return (
        <>
          <polygon points={poly([x - s, y], [x - s * 0.5, y - s * 0.8], [x + s * 0.2, y - s], [x + s * 0.2, y + s * 0.2])} fill={part.color} />
          <polygon points={poly([x + s * 0.2, y - s], [x + s, y - s * 0.2], [x + s * 0.8, y + s * 0.1], [x + s * 0.2, y + s * 0.2])} fill={shade(part.color, -0.3)} />
        </>
      );
    }
    case 'crane': {
      const [ax, ay] = part.at;
      const hook = part.h * 0.5;
      const [hx, hy] = project(ax + part.reach - 0.3, ay, part.h);
      return (
        <>
          {blockFaces(ax - 0.15, ay - 0.15, 0, 0.3, 0.3, part.h, part.color)}
          {blockFaces(ax - 0.9, ay - 0.2, part.h - 0.3, 0.55, 0.4, 0.35, shade(part.color, -0.45))}
          {blockFaces(ax - 0.9, ay - 0.1, part.h, part.reach + 0.9, 0.2, 0.18, part.color)}
          <line x1={r1(hx)} y1={r1(hy)} x2={r1(hx)} y2={r1(hy + (part.h - hook - 0.45) * RISE)} stroke={shade(part.color, 0.3)} strokeWidth={0.9} />
          {blockFaces(ax + part.reach - 0.8, ay - 0.25, hook, 1, 0.5, 0.43, shade(part.color, 0.25))}
        </>
      );
    }
    case 'chimney': {
      const [x, y] = project(part.at[0], part.at[1], (part.z ?? 0) + part.h);
      return (
        <>
          <Cylinder part={{ type: 'cyl', at: part.at, z: part.z, r: 0.24, h: part.h, color: part.color, bands: 1 }} />
          {part.smoke &&
            [0, 1, 2].map((puff) => (
              <circle key={puff} className="tv-smoke" style={{ animationDelay: `${puff * 1.3}s` }} cx={r1(x)} cy={r1(y - 4)} r={5} fill="#c9cbe6" />
            ))}
        </>
      );
    }
    case 'beacon': {
      const [x, y] = project(part.at[0], part.at[1], part.z);
      return (
        <g transform={`translate(${r1(x)} ${r1(y)})`}>
          {part.beam && <polygon className="tv-beam" points="0,0 170,-24 170,24" fill={part.color} opacity={0.16} />}
          <circle r={15} fill={part.color} opacity={0.12} />
          <circle r={8} fill={part.color} opacity={0.28} />
          <circle r={3.4} fill={shade(part.color, 0.5)} />
        </g>
      );
    }
    case 'orb': {
      const [x, y] = project(part.at[0], part.at[1], part.z);
      const radius = part.r * TILE;
      return (
        <>
          <circle className="tv-orb" cx={r1(x)} cy={r1(y)} r={r1(radius * 2)} fill={part.color} opacity={0.14} />
          <circle cx={r1(x)} cy={r1(y)} r={r1(radius * 1.35)} fill={part.color} opacity={0.22} />
          <circle cx={r1(x)} cy={r1(y)} r={r1(radius)} fill={part.color} />
          <circle cx={r1(x - radius * 0.3)} cy={r1(y - radius * 0.3)} r={r1(radius * 0.45)} fill={shade(part.color, 0.6)} opacity={0.85} />
        </>
      );
    }
    case 'cloud': {
      const [x, y] = project(part.at[0], part.at[1], part.z ?? 0);
      const s = part.size * TILE;
      const color = part.color ?? '#d7dcff';
      return (
        <>
          <ellipse cx={r1(x)} cy={r1(y + s * 0.2)} rx={r1(s * 1.3)} ry={r1(s * 0.42)} fill={shade(color, -0.35)} />
          <ellipse cx={r1(x - s * 0.75)} cy={r1(y)} rx={r1(s * 0.6)} ry={r1(s * 0.42)} fill={color} />
          <ellipse cx={r1(x + s * 0.7)} cy={r1(y - s * 0.02)} rx={r1(s * 0.65)} ry={r1(s * 0.45)} fill={color} />
          <ellipse cx={r1(x)} cy={r1(y - s * 0.28)} rx={r1(s * 0.78)} ry={r1(s * 0.58)} fill={shade(color, 0.35)} />
        </>
      );
    }
    case 'ground': {
      const points = part.shape.map(([gx, gy]) => project(gx, gy));
      const cx = points.reduce((sum, p) => sum + p[0], 0) / points.length;
      const cy = points.reduce((sum, p) => sum + p[1], 0) / points.length;
      return (
        <>
          <polygon points={poly(...points)} fill={part.color} stroke={shade(part.color, part.water ? 0.25 : -0.2)} strokeWidth={1} strokeLinejoin="round" />
          {part.water &&
            [-1, 0, 1].map((row) => (
              <line
                key={row}
                className="tv-shimmer"
                style={{ animationDelay: `${(row + 1) * 1.1}s` }}
                x1={r1(cx - 14 + row * 6)}
                y1={r1(cy + row * 7)}
                x2={r1(cx + 10 + row * 6)}
                y2={r1(cy + row * 7)}
                stroke="#e6f6ff"
                strokeWidth={1.2}
                strokeLinecap="round"
              />
            ))}
        </>
      );
    }
    case 'cable': {
      const points = poly(...part.points.map(([gx, gy]) => project(gx, gy)));
      const width = part.width ?? 2;
      return (
        <>
          <polyline points={points} fill="none" stroke={shade(part.color, -0.6)} strokeWidth={width + 2.5} strokeLinecap="round" strokeLinejoin="round" opacity={0.55} />
          <polyline points={points} fill="none" stroke={part.color} strokeWidth={width} strokeLinecap="round" strokeLinejoin="round" opacity={part.flow ? 0.55 : 0.9} />
          {part.flow && (
            <polyline className="tv-flow" points={points} fill="none" stroke={shade(part.color, 0.6)} strokeWidth={width} strokeLinecap="round" strokeLinejoin="round" strokeDasharray="2 12" />
          )}
        </>
      );
    }
    case 'flag': {
      const [x, y] = project(part.at[0], part.at[1], part.z ?? 0);
      const top = y - 1.25 * RISE;
      return (
        <>
          <line x1={r1(x)} y1={r1(y)} x2={r1(x)} y2={r1(top)} stroke="#d9dcf5" strokeWidth={1.1} />
          <polygon points={poly([x, top], [x + 13, top + 4], [x, top + 8.5])} fill={part.color} />
        </>
      );
    }
  }
}
