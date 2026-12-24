import type { SeedFile } from '@techverse/practice-room';
import { NOTIFY_CHART } from '../helm/charts';

/** Two folders on the bastion: a small service to build, and the shop as a compose file. */
const MIB = 1_048_576;

const DEPENDENCIES = { express: '^5.1.0' };
const DEV = { eslint: '^10.0.0', vitest: '^5.0.0' };

export const NOTIFY_FILES: Record<string, SeedFile> = {
  ...Object.fromEntries(Object.entries(NOTIFY_CHART).map(([file, content]) => [`notify/chart/${file}`, { content }])),
  'notify/package.json': { content: `${JSON.stringify({ name: 'notify', version: '0.3.0', private: true, main: 'server.js', scripts: { start: 'node server.js', test: 'vitest run', lint: 'eslint .' }, dependencies: DEPENDENCIES, devDependencies: DEV }, null, 2)}\n` },
  'notify/package-lock.json': { content: `${JSON.stringify({ name: 'notify', version: '0.3.0', lockfileVersion: 3, packages: { '': { dependencies: DEPENDENCIES, devDependencies: DEV } } }, null, 2)}\n`, size: 184_300 },
  'notify/server.js': {
    content: `const express = require('express');
const { required } = require('./config');

const port = Number(process.env.PORT ?? 8080);
const token = required('MAIL_TOKEN');
const app = express();

app.get('/healthz', (_req, res) => res.send('ok\\n'));
app.get('/version', (_req, res) => res.json({ service: 'notify', version: '0.3.0' }));

const server = app.listen(port, () => console.log(\`notify listening on :\${port}\`));
// Kubernetes and Docker ask politely first. A program that ignores this is killed after the grace period.
process.on('SIGTERM', () => server.close(() => process.exit(0)));
`,
  },
  'notify/config.js': { content: "exports.required = (name) => {\n  const value = process.env[name];\n  if (!value) throw new Error(`Missing required environment variable ${name}`);\n  return value;\n};\n" },
  'notify/Dockerfile': {
    content: `# The first version, written in a hurry. It works, and that is all.
FROM node:24
WORKDIR /app
COPY . .
RUN npm install
CMD node server.js
`,
  },
  'notify/.env': { content: '# Only for this machine\nMAIL_TOKEN=paper-mail-local\nCHANNEL=email\n', mode: 0o600 },
  'notify/README.md': {
    content: `# notify

Sends an e-mail when an order leaves the warehouse.

    docker build -t notify:dev .
    docker run -d --name notify --env-file .env -p 8080:8080 notify:dev
    curl localhost:8080/healthz

| Variable     | Needed | Meaning                     |
| ------------ | ------ | --------------------------- |
| MAIL_TOKEN   | yes    | token of the mail service   |
| CHANNEL      | no     | email (default) or sms      |
| PORT         | no     | 8080 by default             |

Registry: registry.paperboat.example/shop/notify
`,
  },
  'notify/node_modules/express/package.json': { content: '{\n  "name": "express",\n  "version": "5.1.0"\n}\n' },
  'notify/node_modules/express/index.js': { content: '// express\n', size: Math.round(4.2 * MIB) },
  'notify/node_modules/eslint/package.json': { content: '{\n  "name": "eslint",\n  "version": "10.0.0"\n}\n' },
  'notify/node_modules/eslint/index.js': { content: '// eslint\n', size: 38 * MIB },
  'notify/node_modules/vitest/package.json': { content: '{\n  "name": "vitest",\n  "version": "5.0.0"\n}\n' },
  'notify/node_modules/vitest/index.js': { content: '// vitest\n', size: 71 * MIB },
};

export const COMPOSE_FILES: Record<string, SeedFile> = {
  'shop-dev/compose.yaml': {
    content: `# The shop on one machine, for development.
name: shop-dev

services:
  db:
    image: postgres:18.1-alpine
    environment:
      POSTGRES_USER: shop
      POSTGRES_PASSWORD: \${DB_PASSWORD}
      POSTGRES_DB: shop
    volumes:
      - db-data:/var/lib/postgresql
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U shop"]
      interval: 5s
      retries: 5

  cache:
    image: redis:8.4-alpine

  notify:
    build: ../notify
    environment:
      MAIL_TOKEN: \${MAIL_TOKEN}
    ports:
      - "8080:8080"
    depends_on:
      db:
        condition: service_healthy
      cache:
        condition: service_started

  proxy:
    image: nginx:1.29-alpine
    ports:
      - "8000:80"
    volumes:
      - ./site:/usr/share/nginx/html:ro

volumes:
  db-data:
`,
  },
  'shop-dev/.env': { content: 'DB_PASSWORD=paper-dev\nMAIL_TOKEN=paper-mail-local\n', mode: 0o600 },
  'shop-dev/site/index.html': { content: '<h1>Paperboat, development</h1>\n' },
};
