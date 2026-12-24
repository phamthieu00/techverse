import type { Command, Ctx, Result } from '@techverse/practice-room';
import { failure, flags, programFile, resolvePath, who } from '@techverse/practice-room';

/** What runs inside a Dockerfile: npm, apk and the commands that add users. */
const MIB = 1_048_576;
const SIZES: Record<string, number> = { express: 4.2, pg: 3.1, redis: 6.4, nodemailer: 2.3, typescript: 64, eslint: 38, vitest: 71, esbuild: 11 };

interface Manifest {
  name?: string;
  version?: string;
  main?: string;
  scripts?: Record<string, string>;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
}

/** Makes a directory and the ones above it, with the rights of whoever asks. */
function mkdirs(ctx: Ctx, path: string): void {
  const parts = path.split('/').filter(Boolean);
  for (let i = 1; i <= parts.length; i++) {
    const dir = `/${parts.slice(0, i).join('/')}`;
    if (!ctx.host.fs.exists(dir)) ctx.host.fs.mkdir(dir, who(ctx), ctx.world.now);
  }
}

export const npm: Command = (ctx, args): Result => {
  const options = flags(args, ['omit', 'prefix', 'w']);
  const [verb = '', name] = options.rest;
  if (options.has('v', 'version')) return { out: '11.6.2\n' };
  const { fs } = ctx.host;
  const path = resolvePath(ctx.cwd, 'package.json');
  if (verb === 'cache') return {};
  if (!fs.exists(path)) return failure(`npm error code ENOENT\nnpm error syscall open\nnpm error path ${path}\nnpm error errno -2\nnpm error enoent Could not read package.json: Error: ENOENT: no such file or directory, open '${path}'`, 254);
  let manifest: Manifest;
  try {
    manifest = JSON.parse(fs.read(path)) as Manifest;
  } catch (error) {
    return failure(`npm error code EJSONPARSE\nnpm error path ${path}\nnpm error JSON.parse ${(error as Error).message}`);
  }
  if (['ci', 'install', 'i'].includes(verb)) {
    const lock = resolvePath(ctx.cwd, 'package-lock.json');
    if (verb === 'ci' && !fs.exists(lock)) return failure('npm error code EUSAGE\nnpm error\nnpm error The `npm ci` command can only install with an existing package-lock.json or\nnpm error npm-shrinkwrap.json with lockfileVersion >= 1. Run an install with npm@5 or\nnpm error later to generate a package-lock.json file, then try again.');
    const production = options.value('omit') === 'dev' || options.has('production') || ctx.host.env.NODE_ENV === 'production';
    const wanted = { ...manifest.dependencies, ...(production ? {} : manifest.devDependencies), ...(verb !== 'ci' && name ? { [name]: 'latest' } : {}) };
    let installed = 0;
    try {
      for (const [entry, version] of Object.entries(wanted)) {
        const home = `${resolvePath(ctx.cwd, 'node_modules')}/${entry}`;
        // `npm ci` starts from nothing, `npm install` keeps what is there.
        if (verb !== 'ci' && fs.exists(`${home}/package.json`)) continue;
        installed++;
        mkdirs(ctx, home);
        fs.write(`${home}/package.json`, `${JSON.stringify({ name: entry, version: version.replace(/^[\^~]/, '') }, null, 2)}\n`, who(ctx), ctx.world.now);
        fs.write(`${home}/index.js`, `// ${entry}\n`, who(ctx), ctx.world.now);
        const node = fs.stat(`${home}/index.js`);
        if (node.type === 'file') node.size = Math.round((SIZES[entry] ?? 3) * MIB);
      }
    } catch {
      return failure(`npm error code EACCES\nnpm error syscall mkdir\nnpm error path ${ctx.cwd}/node_modules\nnpm error errno -13\nnpm error Error: EACCES: permission denied, mkdir '${ctx.cwd}/node_modules'`, 243);
    }
    const count = Object.keys(wanted).length;
    if (installed === 0) return { out: `up to date, audited ${count * 23 + 7} packages in 1s\n\nfound 0 vulnerabilities\n` };
    return { out: `added ${count * 23 + 6} packages, and audited ${count * 23 + 7} packages in ${1 + count}s\n\nfound 0 vulnerabilities\n` };
  }
  const script = verb === 'run' || verb === 'run-script' ? name : verb;
  if (script === undefined || !manifest.scripts?.[script]) return failure(`npm error Missing script: "${script ?? ''}"\nnpm error\nnpm error To see a list of scripts, run:\nnpm error   npm run`);
  const head = `> ${manifest.name ?? ''}@${manifest.version ?? ''} ${script}\n> ${manifest.scripts[script]}\n\n`;
  const tool = manifest.scripts[script].split(' ')[0];
  if (tool !== 'node' && !fs.exists(resolvePath(ctx.cwd, `node_modules/${tool === 'tsc' ? 'typescript' : tool}/package.json`))) return { out: head, err: `sh: ${tool}: not found\n`, code: 127 };
  if (script === 'build') {
    const from = resolvePath(ctx.cwd, 'src');
    if (!fs.exists(from)) return { out: head, err: "error TS18003: No inputs were found in config file.\n", code: 2 };
    mkdirs(ctx, resolvePath(ctx.cwd, 'dist'));
    for (const [file, node] of fs.list(from)) if (node.type === 'file') fs.write(`${resolvePath(ctx.cwd, 'dist')}/${file.replace(/\.ts$/, '.js')}`, node.content, who(ctx), ctx.world.now);
  }
  return { out: `${head}${script === 'test' ? 'Test Files  3 passed (3)\n     Tests  17 passed (17)\n' : ''}` };
};

const PACKAGES: Record<string, { tools: string[]; size: number }> = { curl: { tools: ['curl'], size: 4.1 }, bash: { tools: ['bash'], size: 1.9 }, jq: { tools: ['jq'], size: 1.4 }, 'bind-tools': { tools: ['dig', 'nslookup'], size: 6.2 }, 'postgresql18-client': { tools: ['psql', 'pg_dump', 'pg_isready'], size: 11 }, redis: { tools: ['redis-cli'], size: 5 }, tini: { tools: ['tini'], size: 0.1 }, git: { tools: ['git'], size: 12 }, openssl: { tools: ['openssl'], size: 1.1 }, python3: { tools: ['python3'], size: 44 } };

export const apk: Command = (ctx, args) => {
  const options = flags(args, ['t', 'virtual']);
  const [verb, ...names] = options.rest;
  if (ctx.user !== 'root') return failure('ERROR: Unable to lock database: Permission denied\nERROR: Failed to open apk database: Permission denied', 99);
  if (verb === 'update' || verb === 'upgrade') return { out: 'fetch https://dl-cdn.alpinelinux.org/alpine/v3.23/main/x86_64/APKINDEX.tar.gz\nOK: 26142 distinct packages available\n' };
  if (verb === 'del') {
    for (const name of names) for (const tool of PACKAGES[name]?.tools ?? []) if (ctx.host.fs.exists(`/usr/bin/${tool}`)) ctx.host.fs.remove(`/usr/bin/${tool}`, who(ctx));
    return { out: 'OK: 9 MiB in 18 packages\n' };
  }
  if (verb !== 'add') return failure('apk-tools 3.0.3\n\nusage: apk add|del|update [--no-cache] PACKAGE...');
  const unknown = names.filter((name) => !PACKAGES[name.split('=')[0]]);
  if (unknown.length > 0) return failure(`ERROR: unable to select packages:\n${unknown.map((name) => `  ${name} (no such package):\n    required by: world[${name}]\n`).join('')}`.trimEnd());
  let out = 'fetch https://dl-cdn.alpinelinux.org/alpine/v3.23/main/x86_64/APKINDEX.tar.gz\n';
  for (const [index, name] of names.entries()) {
    const { tools, size } = PACKAGES[name.split('=')[0]];
    for (const tool of tools) ctx.host.fs.seed({ [`/usr/bin/${tool}`]: { content: programFile(tool), mode: 0o755, mtime: ctx.world.now, size: Math.round((size / tools.length) * MIB) } });
    out += `(${index + 1}/${names.length}) Installing ${name}\n`;
  }
  if (!options.has('no-cache')) ctx.host.fs.seed({ '/var/cache/apk/APKINDEX.tar.gz': { content: 'index\n', mtime: ctx.world.now, size: 3 * MIB } });
  return { out: `${out}Executing busybox trigger\nOK: ${8 + names.length * 4} MiB in ${16 + names.length} packages\n` };
};

/** Debian's package manager knows the same few packages. */
const aptGet: Command = (ctx, args) => {
  const [verb, ...names] = args.filter((arg) => !arg.startsWith('-'));
  if (ctx.user !== 'root') return failure('E: Could not open lock file /var/lib/dpkg/lock-frontend - open (13: Permission denied)\nE: Unable to acquire the dpkg frontend lock (/var/lib/dpkg/lock-frontend), are you root?', 100);
  const lists = '/var/lib/apt/lists/deb.debian.org_trixie';
  if (verb === 'update') {
    ctx.host.fs.seed({ [lists]: { content: 'lists\n', mtime: ctx.world.now, size: 19 * MIB } });
    return { out: 'Get:1 http://deb.debian.org/debian trixie InRelease [138 kB]\nReading package lists... Done\n' };
  }
  if (verb !== 'install') return {};
  const unknown = names.find((name) => !PACKAGES[name] || !ctx.host.fs.exists(lists));
  if (unknown) return failure(`Reading package lists...\nBuilding dependency tree...\nE: Unable to locate package ${unknown}`, 100);
  for (const name of names) for (const tool of PACKAGES[name].tools) ctx.host.fs.seed({ [`/usr/bin/${tool}`]: { content: programFile(tool), mode: 0o755, mtime: ctx.world.now, size: Math.round((PACKAGES[name].size / PACKAGES[name].tools.length) * MIB) } });
  return { out: names.map((name) => `Setting up ${name} ...\n`).join('') };
};

/** BusyBox: `adduser -D app`, `adduser -S -G group app`. Debian's `useradd` is not there. */
export const adduser: Command = (ctx, args) => {
  const options = flags(args, ['u', 'G', 'h', 's', 'g', 'ingroup', 'uid']);
  const name = options.rest[0];
  if (!name) return failure('BusyBox v1.37.0 multi-call binary.\n\nUsage: adduser [OPTIONS] USER [GROUP]');
  if (ctx.user !== 'root') return failure('adduser: permission denied (are you root?)');
  const { fs } = ctx.host;
  const passwd = fs.read('/etc/passwd');
  if (passwd.split('\n').some((line) => line.startsWith(`${name}:`))) return failure(`adduser: user '${name}' in use`);
  const uid = Number(options.value('u', 'uid') ?? 1000 + (passwd.match(/:100\d:/g)?.length ?? 0));
  fs.seed({ '/etc/passwd': `${passwd}${name}:x:${uid}:${uid}:Linux User,,,:/home/${name}:/bin/sh\n`, '/etc/group': `${fs.read('/etc/group')}${name}:x:${uid}:\n`, [`/home/${name}`]: { dir: true, owner: name } });
  return {};
};

const addgroup: Command = (ctx, args) => {
  const [name] = flags(args, ['g', 'gid']).rest;
  if (!name) return failure('Usage: addgroup [-g GID] [-S] GROUP');
  const text = ctx.host.fs.read('/etc/group');
  if (!text.split('\n').some((line) => line.startsWith(`${name}:`))) ctx.host.fs.seed({ '/etc/group': `${text}${name}:x:${1100 + text.length % 100}:\n` });
  return {};
};

const node: Command = (ctx, args) => {
  if (args[0] === '-v' || args[0] === '--version') return { out: 'v24.12.0\n' };
  if (args[0] === '-e' || args[0] === '-p') return { out: /process\.version/.test(args[1] ?? '') ? 'v24.12.0\n' : /process\.env\.(\w+)/.exec(args[1] ?? '') ? `${ctx.host.env[/process\.env\.(\w+)/.exec(args[1])?.[1] ?? ''] ?? 'undefined'}\n` : '' };
  return failure('node: in this lab the server runs as the main program of a container; try docker run');
};

export const BUILD_TOOLS: Record<string, Command> = { addgroup, adduser, apk, 'apt-get': aptGet, node, npm };
