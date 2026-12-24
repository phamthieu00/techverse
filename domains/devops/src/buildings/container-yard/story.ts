import { L, same, type LocalizedText } from '@techverse/i18n';
import type { StatePanel } from '@techverse/lab-engine';
import { formatBytes, short, type Context, type Host, type Image, type Instruction } from './docker';

/**
 * The checkout-api service every Container Yard unit packs: a small Node.js
 * HTTP service with a VAT helper. Version 1.4.1 rounds VAT down; the fix
 * rounds to the nearest cent. Everything else in the context stays the same.
 */

export const REPO = 'registry.example.com/shop/checkout-api';
export const REGISTRY_HOST = 'registry.example.com';

const TOTAL_FLOOR = ['export function gross(net: number): number {', '  return Math.floor(net * (1 + VAT_RATE) * 100) / 100;', '}'].join('\n');
const TOTAL_ROUND = ['export function gross(net: number): number {', '  return Math.round(net * (1 + VAT_RATE) * 100) / 100;', '}'].join('\n');

const SHARED: Context = {
  'package.json': { bytes: 1_240, content: '{"name":"checkout-api","version":"1.4.0","scripts":{"build":"tsc"}}' },
  'package-lock.json': { bytes: 98_300, content: 'lockfileVersion 3 · fastify 5 · pg 8 · typescript 5 (dev) · vitest 3 (dev)' },
  'tsconfig.json': { bytes: 420, content: '{"compilerOptions":{"outDir":"dist","target":"es2022"}}' },
  'src/server.ts': { bytes: 3_100, content: "fastify().get('/health', …).get('/quote', …).listen({ host: process.env.HOST, port: 3000 })" },
};

/** The context before the fix: VAT rounded down. */
export const CONTEXT_FLOOR: Context = { ...SHARED, 'src/total.ts': { bytes: 610, content: TOTAL_FLOOR } };
/** The same context with the one-line fix in src/total.ts. */
export const CONTEXT_ROUND: Context = { ...SHARED, 'src/total.ts': { bytes: 610, content: TOTAL_ROUND } };

/** Dependencies first, then the source: a code change only reruns the last two steps. */
export const DOCKERFILE_ORDERED: Instruction[] = [
  { op: 'FROM', image: 'node:22-alpine' },
  { op: 'WORKDIR', value: '/app' },
  { op: 'COPY', sources: ['package.json', 'package-lock.json'], dest: './' },
  { op: 'RUN', command: 'npm ci' },
  { op: 'COPY', sources: ['.'], dest: '.' },
  { op: 'RUN', command: 'npm run build' },
  { op: 'CMD', value: '["node", "dist/server.js"]' },
];

/** The source copied before the install: any edit busts the cache for npm ci. */
export const DOCKERFILE_UNORDERED: Instruction[] = [
  { op: 'FROM', image: 'node:22-alpine' },
  { op: 'WORKDIR', value: '/app' },
  { op: 'COPY', sources: ['.'], dest: '.' },
  { op: 'RUN', command: 'npm ci' },
  { op: 'RUN', command: 'npm run build' },
  { op: 'CMD', value: '["node", "dist/server.js"]' },
];

/** Build with every tool, ship only the runtime: production dependencies and dist/. */
export const DOCKERFILE_MULTI_STAGE: Instruction[] = [
  { op: 'FROM', image: 'node:22-alpine', stage: 'build' },
  { op: 'WORKDIR', value: '/app' },
  { op: 'COPY', sources: ['package.json', 'package-lock.json'], dest: './' },
  { op: 'RUN', command: 'npm ci' },
  { op: 'COPY', sources: ['.'], dest: '.' },
  { op: 'RUN', command: 'npm run build' },
  { op: 'FROM', image: 'node:22-alpine' },
  { op: 'WORKDIR', value: '/app' },
  { op: 'ENV', value: 'NODE_ENV=production' },
  { op: 'COPY', sources: ['package.json', 'package-lock.json'], dest: './' },
  { op: 'RUN', command: 'npm ci --omit=dev' },
  { op: 'COPY', sources: ['/app/dist'], dest: './dist', from: 'build' },
  { op: 'USER', value: 'node' },
  { op: 'EXPOSE', value: '3000' },
  { op: 'CMD', value: '["node", "dist/server.js"]' },
];

export const VAT_RATE = 0.19;

/** What GET /quote?net=… answers, computed from the dist/total.js inside the image. */
export function quote(image: Image | undefined, net: number): string {
  const code = image?.files['/app/dist/total.js'] ?? '';
  const cents = net * (1 + VAT_RATE) * 100;
  const gross = (code.includes('Math.round') ? Math.round(cents) : Math.floor(cents)) / 100;
  return JSON.stringify({ net, vatRate: VAT_RATE, gross });
}

/** What the command printed, one row per line. */
export function terminalPanel(nodeId: string, command: string, lines: string[], id = 'terminal'): StatePanel {
  const rows = lines.length === 0 || lines.every((line) => line.trim() === '') ? ['(no output)'] : lines;
  return { id, nodeId, title: L('Terminal', 'Terminal'), columns: [`$ ${command}`], rows: rows.map((line) => [line]) };
}

export function dockerfilePanel(nodeId: string, text: string): StatePanel {
  return { id: 'dockerfile', nodeId, title: same('Dockerfile'), columns: ['Dockerfile'], rows: text.split('\n').map((line) => [line === '' ? ' ' : line]) };
}

/** `docker history`-like view of the layers an image is made of, newest first. */
export function layersPanel(nodeId: string, image: Image, title: LocalizedText): StatePanel {
  return {
    id: 'layers',
    nodeId,
    title,
    columns: ['LAYER', 'CREATED BY', 'SIZE'],
    rows: [...image.layers].reverse().map((layer) => [short(layer.digest), layer.createdBy, formatBytes(layer.bytes)]),
  };
}

/** `docker image ls --digests REPO` on a host. */
export function imageListLines(host: Host, repository: string): string[] {
  const lines = ['REPOSITORY                               TAG       DIGEST                                                                    IMAGE ID       CREATED          SIZE'];
  for (const [id, local] of Object.entries(host.images)) {
    const tagEntry = Object.entries(host.tags).find(([ref, target]) => target === id && ref.startsWith(`${repository}:`));
    const tag = tagEntry ? tagEntry[0].slice(repository.length + 1) : '<none>';
    const repoDigest = Object.entries(host.repoDigests).find(([, target]) => target === id)?.[0] ?? '<none>';
    lines.push(`${repository}   ${tag.padEnd(8)}  ${repoDigest.padEnd(71)}   ${short(id)}   ${local.created.padEnd(14)}   ${formatBytes(local.image.bytes)}`);
  }
  return lines;
}
