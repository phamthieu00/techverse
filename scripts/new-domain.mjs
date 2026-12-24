#!/usr/bin/env node
// Scaffolds a domain package under domains/<id>.
//
//   pnpm new:domain <id> [<id> ...]   (or: node scripts/new-domain.mjs <id>)
//
// It only creates files that do not exist yet, so it is safe to re-run.
// It writes package.json, src/index.ts and a minimal src/manifest.ts that
// already validates. Then replace the TODOs, add the package to
// apps/web/package.json, run `pnpm install` to link it, and register the
// manifest in apps/web/src/registry.ts.
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const ids = process.argv.slice(2);

if (ids.length === 0) {
  console.error('usage: node scripts/new-domain.mjs <id> [<id> ...]');
  process.exit(1);
}

function writeIfMissing(path, content) {
  if (existsSync(path)) {
    console.log(`  keep   ${path.slice(root.length + 1)}`);
    return;
  }
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
  console.log(`  create ${path.slice(root.length + 1)}`);
}

for (const id of ids) {
  if (!/^[a-z][a-z0-9-]*$/.test(id)) {
    console.error(`invalid domain id "${id}": use lowercase letters, digits and dashes`);
    process.exit(1);
  }
  const dir = join(root, 'domains', id);
  console.log(`domain ${id}`);

  writeIfMissing(
    join(dir, 'package.json'),
    `${JSON.stringify(
      {
        name: `@techverse/domain-${id}`,
        version: '0.1.0',
        private: true,
        type: 'module',
        exports: { '.': './src/index.ts' },
        sideEffects: ['*.css'],
        dependencies: {
          '@techverse/domain-contracts': 'workspace:*',
          '@techverse/i18n': 'workspace:*',
          '@techverse/lab-engine': 'workspace:*',
        },
      },
      null,
      2,
    )}\n`,
  );

  writeIfMissing(
    join(dir, 'src', 'index.ts'),
    `export { manifest } from './manifest';\n`,
  );

  // A minimal manifest that already passes validateRegistry: one district with
  // one planned building, drawn by a single block on a small island. Replace
  // every TODO; the Vietnamese strings must be real translations, not copies.
  const title = id
    .split('-')
    .map((word) => word[0].toUpperCase() + word.slice(1))
    .join(' ');
  writeIfMissing(
    join(dir, 'src', 'manifest.ts'),
    `import { DEFAULT_PROGRESS, type DomainManifest } from '@techverse/domain-contracts';
import { L } from '@techverse/i18n';

export const manifest: DomainManifest = {
  id: '${id}',
  kind: 'island',
  status: 'foundation',
  name: L('${title}', 'TODO: ${title} (vi)'),
  tagline: L('TODO: one line on why this territory matters.', 'TODO'),
  description: L('TODO: what the learner explores here.', 'TODO'),
  palette: { primary: '#7aa2ff', accent: '#c4d4ff', glow: '#6d8cff' },
  // TODO: pick a free spot on the world map (see the other manifests).
  map: { x: 2400, y: 1800 },
  scene: {
    base: { radius: 6, style: 'rock', top: '#3b4a7a', topAccent: '#4b5d96', side: '#262f55' },
    parts: [{ type: 'box', site: 'first-building', at: [-1, -1], size: [2, 2, 2], color: '#7aa2ff' }],
  },
  progress: DEFAULT_PROGRESS,
  learningPath: ['first-building'],
  districts: [
    {
      id: 'first-district',
      name: L('TODO: district name', 'TODO'),
      description: L('TODO: what this district is about.', 'TODO'),
      buildings: [
        {
          id: 'first-building',
          site: 'first-building',
          status: 'planned',
          name: L('TODO: building name', 'TODO'),
          summary: L('TODO: what this building teaches.', 'TODO'),
          topics: [L('TODO: first topic', 'TODO')],
          units: [],
        },
      ],
    },
  ],
  links: [],
};
`,
  );
}
