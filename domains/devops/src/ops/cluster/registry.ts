import { digest } from './units';

/** One image: what it runs, and what is inside. */
export interface Image {
  repo: string;
  tag: string;
  /** Content digest without the `sha256:` prefix. The same content always has the same one. */
  id: string;
  /** Key into `APPS`. */
  app: string;
  version: string;
  sizeMi: number;
  created: number;
  entrypoint: string[];
  cmd: string[];
  env: Record<string, string>;
  workdir: string;
  user: string;
  ports: number[];
  files: Record<string, string>;
  /** Programs besides the main one. A distroless image has none, not even a shell. */
  tools: readonly string[];
  layers: { id: string; by: string; sizeMi: number; created?: number }[];
  labels?: Record<string, string>;
  healthcheck?: string;
  /** Accounts that a build has added. */
  users?: string[];
}

/** Splits `registry.example.com/shop/api:1.8.2`; without a tag it means `latest`. */
export function parseRef(ref: string): { host: string; repo: string; tag: string; full: string } {
  const [name, digestPart] = ref.split('@');
  const colon = name.lastIndexOf(':');
  const hasTag = colon > name.lastIndexOf('/');
  const path = hasTag ? name.slice(0, colon) : name;
  const tag = digestPart ?? (hasTag ? name.slice(colon + 1) : 'latest');
  const first = path.split('/')[0];
  const host = path.includes('/') && (/[.:]/.test(first) || first === 'localhost') ? first : 'docker.io';
  const repo = path.replace(/^docker\.io\//, '').replace(/^library\//, '');
  return { host, repo, tag, full: `${repo}:${tag}` };
}

const SHELL = ['base64', 'cat', 'chmod', 'cp', 'cut', 'date', 'df', 'diff', 'du', 'echo', 'env', 'find', 'grep', 'head', 'hostname', 'id', 'ls', 'mkdir', 'mv', 'ps', 'rm', 'sed', 'sh', 'sleep', 'sort', 'tail', 'tee', 'touch', 'tr', 'uname', 'uniq', 'vi', 'wc', 'whoami', 'xargs'] as const;
/** Alpine and BusyBox bring a small network toolbox. */
export const BUSYBOX = [...SHELL, 'nc', 'nslookup', 'ping', 'wget'] as const;
export const DEBIAN = [...SHELL, 'awk', 'bash', 'stat'] as const;
const CURL = [...BUSYBOX, 'curl'] as const;

export const PRIVATE_HOST = 'registry.paperboat.example';
export const REGISTRY_USER = { name: 'deployer', password: 'boat-pull-7731' };

const DAY = 86_400_000;

interface Spec extends Partial<Omit<Image, 'repo' | 'tag' | 'id' | 'app' | 'sizeMi' | 'layers'>> {
  /** Days before the lab begins. */
  days?: number;
}

export function image(repo: string, tag: string, app: string, sizeMi: number, spec: Spec, now: number): Image {
  const { days = 40, ...rest } = spec;
  const id = digest(`${repo}:${tag}`);
  return {
    repo,
    tag,
    id,
    app,
    sizeMi,
    version: tag.replace(/^v/, '').replace(/-.*/, ''),
    created: now - days * DAY,
    entrypoint: rest.cmd ? [] : [`/${app}`],
    cmd: [],
    env: {},
    workdir: '/',
    user: 'root',
    ports: [],
    files: {},
    tools: BUSYBOX,
    layers: [{ id: digest(`base:${repo}:${Math.round(sizeMi / 40)}`), by: 'ADD rootfs.tar.gz /', sizeMi: Math.round(sizeMi * 0.6) }, { id: digest(`top:${id}`), by: repo.startsWith(PRIVATE_HOST) ? 'COPY . .' : 'RUN /bin/sh -c set -eux; ./install.sh', sizeMi: Math.round(sizeMi * 0.4) }],
    ...rest,
  };
}

const NODE_FILES = (name: string, version: string): Record<string, string> => ({
  '/app/package.json': `{\n  "name": "@paperboat/${name}",\n  "version": "${version}",\n  "main": "src/server.js"\n}\n`,
  '/app/src/server.js': `// ${name} ${version}\nconst config = require('./config');\nrequire('./app').listen(config.port);\n`,
});

const NGINX_FILES: Record<string, string> = {
  '/etc/nginx/conf.d/default.conf': 'server {\n    listen 80;\n    server_name localhost;\n    location / {\n        root /usr/share/nginx/html;\n        index index.html;\n    }\n}\n',
  '/usr/share/nginx/html/index.html': '<!DOCTYPE html>\n<html>\n<head>\n<title>Welcome to nginx!</title>\n</head>\n<body>\n<h1>Welcome to nginx!</h1>\n</body>\n</html>\n',
};

export type PullResult = { image: Image } | { error: 'not-found' | 'unauthorized' };

/** Public registries and the company's private one. */
export class Registry {
  readonly images = new Map<string, Image>();
  /** Bytes already stored, by layer: a push skips them. */
  readonly layers = new Set<string>();

  constructor(now: number) {
    const add = (repo: string, tags: string | string[], app: string, sizeMi: number, spec: Spec = {}) => {
      for (const tag of Array.isArray(tags) ? tags : [tags]) this.store(image(repo, tag, app, sizeMi, spec, now));
    };
    const shop = `${PRIVATE_HOST}/shop`;
    const node = { workdir: '/app', user: 'node', entrypoint: ['docker-entrypoint.sh'], cmd: ['node', 'src/server.js'], tools: CURL, env: { NODE_VERSION: '24.12.0', NODE_ENV: 'production' } };
    ['1.8.1', '1.8.2', '1.9.0', '1.9.1', '1.9.2', '2.0.0'].forEach((version, index) => add(`${shop}/api`, version, 'api', 184, { ...node, ports: [8080], days: 24 - index * 4, files: NODE_FILES('api', version) }));
    ['3.4.0', '3.4.1', '3.5.0'].forEach((version, index) => add(`${shop}/web`, version, 'web', 48, { ports: [8080], user: 'nginx', tools: [...CURL, 'nginx'], cmd: ['nginx', '-g', 'daemon off;'], days: 20 - index * 5 }));
    add(`${shop}/payments`, ['0.7.3', '0.7.4'], 'payments', 21, { ports: [8080], user: 'nonroot', tools: [], entrypoint: ['/payments'], days: 30 });
    add(`${shop}/worker`, ['1.8.2', '1.9.2'], 'worker', 176, { ...node, cmd: ['node', 'src/worker.js'], days: 16, files: NODE_FILES('worker', '1.8.2') });
    add(`${shop}/notify`, ['0.1.0', '0.2.0'], 'notify', 24, { ports: [8080], user: 'nonroot', tools: BUSYBOX, entrypoint: ['/notify'], days: 9 });
    add('postgres', ['18.1-alpine', '18-alpine', '17-alpine'], 'postgres', 279, { ports: [5432], entrypoint: ['docker-entrypoint.sh'], cmd: ['postgres'], user: 'postgres', tools: [...BUSYBOX, 'pg_dump', 'pg_isready', 'psql', 'gzip'], env: { PGDATA: '/var/lib/postgresql/18/docker' } });
    add('redis', ['8.4-alpine', '8-alpine', 'latest'], 'redis', 71, { ports: [6379], entrypoint: ['docker-entrypoint.sh'], cmd: ['redis-server'], user: 'redis', tools: [...BUSYBOX, 'redis-cli'], version: '8.4.0' });
    add('nginx', ['1.29-alpine', '1.29', 'alpine', 'latest'], 'nginx', 62, { ports: [80], tools: [...CURL, 'nginx'], entrypoint: ['/docker-entrypoint.sh'], cmd: ['nginx', '-g', 'daemon off;'], version: '1.29.4', files: NGINX_FILES });
    const plainNode = { entrypoint: ['docker-entrypoint.sh'], cmd: ['node'], env: { NODE_VERSION: '24.12.0' }, version: '24.12.0' };
    add('node', ['24-alpine', '22-alpine'], 'node', 163, { ...plainNode, tools: [...BUSYBOX, 'node', 'npm'] });
    add('node', '24-slim', 'node', 238, { ...plainNode, tools: [...DEBIAN, 'node', 'npm'] });
    add('node', ['24', 'latest'], 'node', 1128, { ...plainNode, tools: [...DEBIAN, 'curl', 'git', 'node', 'npm'] });
    add('gcr.io/distroless/nodejs24-debian13', ['nonroot', 'latest'], 'node', 121, { tools: [], entrypoint: ['/nodejs/bin/node'], user: 'nonroot', env: { NODE_VERSION: '24.12.0' }, version: '24.12.0' });
    add('alpine', ['3.23', '3.22', 'latest'], 'shell', 8, { cmd: ['/bin/sh'], version: '3.23' });
    add('busybox', ['1.37', 'latest'], 'shell', 4, { cmd: ['sh'], version: '1.37' });
    add('curlimages/curl', ['8.17.0', 'latest'], 'shell', 22, { entrypoint: ['curl'], user: 'curl_user', tools: CURL, version: '8.17.0' });
    add('nicolaka/netshoot', ['v0.14', 'latest'], 'shell', 190, { cmd: ['zsh'], tools: [...CURL, 'bash', 'dig', 'ss'], version: '0.14' });
    const k8s = 'registry.k8s.io';
    for (const name of ['kube-apiserver', 'kube-controller-manager', 'kube-scheduler', 'kube-proxy']) add(`${k8s}/${name}`, 'v1.36.3', name, name === 'kube-scheduler' ? 71 : 96, { tools: [], entrypoint: [name] });
    add(`${k8s}/etcd`, '3.6.6-0', 'etcd', 62, { tools: ['etcdctl'], entrypoint: ['etcd'] });
    add(`${k8s}/coredns/coredns`, 'v1.13.2', 'coredns', 24, { tools: [], entrypoint: ['/coredns'] });
    add(`${k8s}/pause`, '3.10.1', 'shell', 1, { tools: [] });
    add(`${k8s}/metrics-server/metrics-server`, 'v0.8.1', 'metrics-server', 23, { tools: [] });
    add(`${k8s}/kube-state-metrics/kube-state-metrics`, 'v2.18.0', 'kube-state-metrics', 18, { tools: [] });
    add('quay.io/calico/node', 'v3.31.3', 'calico', 148, { tools: DEBIAN });
    add('quay.io/calico/kube-controllers', 'v3.31.3', 'calico', 52, { tools: [] });
    add(`${PRIVATE_HOST}/platform/csi-driver`, 'v1.14.0', 'csi', 41, { tools: [] });
    add('quay.io/metallb/controller', 'v0.15.3', 'metallb', 27, { tools: [] });
    add('quay.io/metallb/speaker', 'v0.15.3', 'metallb', 31, { tools: [] });
    add('traefik', 'v3.6.4', 'traefik', 58, { tools: BUSYBOX, entrypoint: ['/entrypoint.sh'], cmd: ['traefik'] });
    for (const name of ['controller', 'webhook', 'cainjector']) add(`quay.io/jetstack/cert-manager-${name}`, 'v1.19.2', 'cert-manager', 24, { tools: [] });
    add('quay.io/prometheus/prometheus', 'v3.8.1', 'prometheus', 122, { tools: BUSYBOX });
    add('quay.io/prometheus/alertmanager', 'v0.30.0', 'alertmanager', 33, { tools: BUSYBOX });
    add('quay.io/prometheus/node-exporter', 'v1.10.2', 'node-exporter', 13, { tools: BUSYBOX });
    add('grafana/grafana', '12.3.1', 'grafana', 214, { tools: DEBIAN });
  }

  store(entry: Image): void {
    this.images.set(`${entry.repo}:${entry.tag}`, entry);
    for (const layer of entry.layers) this.layers.add(layer.id);
  }

  find(ref: string): Image | undefined {
    const { full, repo, tag } = parseRef(ref);
    return this.images.get(full) ?? (tag.startsWith('sha256:') ? [...this.images.values()].find((entry) => entry.repo === repo && tag === `sha256:${entry.id}`) : undefined);
  }

  /** `login` is what the client presents: `user:password`, or null. */
  pull(ref: string, login: string | null): PullResult {
    const { host } = parseRef(ref);
    if (host === PRIVATE_HOST && login !== `${REGISTRY_USER.name}:${REGISTRY_USER.password}`) return { error: 'unauthorized' };
    const found = this.find(ref);
    return found ? { image: found } : { error: 'not-found' };
  }
}
