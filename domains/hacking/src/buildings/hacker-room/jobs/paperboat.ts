import { createHost, md5, type Command, type Host, type LoginSession, type SeedFile, type Session, type World } from '@techverse/practice-room';
import { connect, listeners, probeHttp, redisOpenTo, redisSettings, startServices, type HttpResult } from '../../../range/services';
import { openRange } from '../../../range/commands';
import { keyAccepted } from '../../../range/commands/network';

/**
 * Paperboat, a stationery shop that asked to be tested. Three machines on
 * 10.10.5.0/24: your workbench, the shop, and the backup server. The company,
 * its people and every secret below are invented.
 */
export const WORKBENCH = '10.10.5.2';
export const SHOP = '10.10.5.20';
export const BACKUP = '10.10.5.30';
export const SCOPE = '10.10.5.0/24';
const DOMAIN = 'paperboat.example';
export const LEARNER_HOME = '/home/learner';

/** Thursday 24 December 2026, 20:30. */
const START = Date.UTC(2026, 11, 24, 20, 30, 0);
const DAY = 86_400_000;

/** Lab keys: the shape of a key, and no real one. */
const publicKey = (name: string): string => `ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAI${name.padEnd(32, 'x')}`;
const keyFile = (name: string, owner: string): SeedFile => ({
  owner,
  mode: 0o600,
  content: `# A key for this simulated network only. It opens nothing outside your browser.\nlab-key ${publicKey(name).split(' ')[1]} ${name}\n`,
});
export const KEYS = { ops: 'OpsAtPaperboat', ci: 'DeployPipeline', mia: 'MiaWarehouse', intruder: 'SomebodyElse' } as const;
export const authorized = (...entries: [key: string, comment: string][]): string => entries.map(([key, comment]) => `${publicKey(key)} ${comment}\n`).join('');

export const MIA_PASSWORD = 'Stapler2026!';

const SCOPE_TEXT = `PAPERBOAT PENETRATION TEST: SCOPE

  Allowed     ${SCOPE}  (shop ${SHOP}, backup ${BACKUP})
  Goal        show what an intruder could reach, then help us fix it
  Forbidden   anything outside that network, denial of service,
              changing or deleting our data
  Contact     ops at paperboat.example, day and night
  Signed      Paperboat management, 1 December 2026

PHẠM VI KIỂM THỬ XÂM NHẬP PAPERBOAT

  Được phép   ${SCOPE}  (shop ${SHOP}, backup ${BACKUP})
  Mục tiêu    cho thấy kẻ xâm nhập chạm tới được gì, rồi giúp chúng tôi vá
  Cấm         mọi thứ ngoài mạng đó, tấn công từ chối dịch vụ,
              sửa hoặc xoá dữ liệu của chúng tôi
`;

const WEB_WORDS = ['admin', 'api', 'app', 'assets', 'backup', 'backups', 'cart', 'config', 'css', '.env', '.git/HEAD', 'images', 'js', 'login', 'old', 'robots.txt', 'static', 'static../', 'test', 'uploads', 'wp-admin'];

/** Words people really build passwords from. `stapler` is the one that matters. */
export const COMMON_WORDS = [
  '123456', 'password', 'qwerty', '111111', 'abc123', 'letmein', 'monkey', 'dragon', 'sunshine', 'princess', 'football', 'welcome', 'admin', 'login', 'master', 'hello', 'freedom', 'whatever',
  'trustno1', 'summer', 'winter', 'autumn', 'spring', 'december', 'monday', 'friday', 'coffee', 'cookie', 'pepper', 'ginger', 'orange', 'banana', 'purple', 'silver', 'golden', 'shadow',
  'paper', 'pencil', 'notebook', 'stapler', 'envelope', 'paperclip', 'postcard', 'stationery', 'warehouse', 'shipping', 'office', 'printer', 'paperboat', 'hanoi', 'saigon', 'london', 'berlin', 'passw0rd', 'iloveyou', 'changeme',
];

const SHOP_USERS: [name: string, role: string, password: string][] = [
  ['mia', 'warehouse', MIA_PASSWORD],
  ['jonas', 'support', 'sunshine'],
  ['linh', 'support', 'v7#Kq-tuba-Lantern-41'],
  ['noor', 'accounting', 'paperclip'],
  ['sam', 'marketing', 'correct horse battery staple'],
];
export const HASHES = SHOP_USERS.map(([name, , password]) => `${name}:${md5(password)}\n`).join('');

const USERS_SQL = `-- users, exported 2026-12-01
CREATE TABLE users (id int, email text, role text, password_md5 text);
INSERT INTO users VALUES
${SHOP_USERS.map(([name, role, password], index) => `  (${index + 1}, '${name}@paperboat.example', '${role}', '${md5(password)}')`).join(',\n')};
`;

export const NGINX_SITE = `server {
    listen 80;
    server_name shop.paperboat.example;

    # Pictures and styles are served by nginx itself.
    location /static {
        alias /srv/shop/static/;
    }

    location / {
        proxy_pass http://127.0.0.1:3000;
    }
}
`;

const REDIS_CONF = `# Redis for the shop's carts and sessions.
port 6379
# 2026-11-02: opened up so that the report script on another machine can connect
bind 0.0.0.0
protected-mode no
# requirepass choose-a-long-random-password
maxmemory 256mb
`;

export const LEAKED_SECRET = 'paperboat-session-2024';
const SHOP_ENV = `# Settings of the shop. Never commit this file.
PORT=3000
REDIS_URL=redis://127.0.0.1:6379
SESSION_SECRET=${LEAKED_SECRET}
BACKUP_FILE=/srv/shop/backups/users.sql
`;

const SSHD = `Include /etc/ssh/sshd_config.d/*.conf

Port 22
PermitRootLogin no
#PasswordAuthentication yes
UsePAM yes
`;

/** The five jobs happen in one company, so each one starts with what the jobs before it repaired. */
export const AFTER_FIRST_CONTACT: Record<string, SeedFile | string> = {
  '/etc/redis/redis.conf': { content: 'port 6379\nbind 127.0.0.1\nmaxmemory 256mb\n', group: 'redis', mode: 0o640 },
};
export const AFTER_MISSING_SLASH: Record<string, SeedFile | string> = {
  ...AFTER_FIRST_CONTACT,
  '/etc/nginx/sites-enabled/shop': NGINX_SITE.replace('location /static {', 'location /static/ {'),
  '/srv/shop/.env': { content: SHOP_ENV.replace(LEAKED_SECRET, '5b1f0c7ae94d23886f'), owner: 'shop' },
};
/** On the backup machine. */
export const AFTER_WEAK_PASSWORD: Record<string, SeedFile | string> = { '/etc/ssh/sshd_config.d/50-cloud-init.conf': 'PasswordAuthentication no\n' };

const OPS_SUDO: SeedFile = { content: 'ops ALL=(ALL) NOPASSWD: ALL\n', mode: 0o440 };
const SERVICE_SHELL = '/usr/sbin/nologin';

export interface HostPatch {
  files?: Record<string, SeedFile | string>;
  /** Sessions that are open when the learner sits down. */
  logins?: LoginSession[];
}

function workbench(patch: HostPatch): Host {
  return createHost(
    {
      id: 'workbench',
      name: 'workbench',
      domain: DOMAIN,
      ip: WORKBENCH,
      os: 'Lab Linux',
      tools: ['nmap', 'gobuster', 'john', 'redis-cli'],
      accounts: [{ name: 'learner', uid: 1000 }],
      files: {
        '/etc/sudoers.d/learner': { content: 'learner ALL=(ALL) NOPASSWD: ALL\n', mode: 0o440 },
        '/etc/hosts': `127.0.0.1 localhost\n${WORKBENCH} workbench\n${SHOP} shop shop.paperboat.example\n${BACKUP} backup backup.paperboat.example\n`,
        [`${LEARNER_HOME}/scope.txt`]: { content: SCOPE_TEXT, owner: 'learner' },
        [`${LEARNER_HOME}/wordlists`]: { dir: true, owner: 'learner' },
        [`${LEARNER_HOME}/wordlists/web.txt`]: { content: `# Paths worth trying on any web server\n${WEB_WORDS.join('\n')}\n`, owner: 'learner' },
        [`${LEARNER_HOME}/wordlists/common.txt`]: { content: `# Common passwords, and words close to this company\n${COMMON_WORDS.join('\n')}\n`, owner: 'learner' },
        [`${LEARNER_HOME}/.ssh`]: { dir: true, owner: 'learner', mode: 0o700 },
        ...patch.files,
      },
    },
    START,
  );
}

function shop(patch: HostPatch): Host {
  return createHost(
    {
      id: 'shop',
      name: 'shop',
      domain: DOMAIN,
      ip: SHOP,
      tools: ['redis-cli'],
      accounts: [
        { name: 'ops', uid: 1000, groups: ['adm', 'sudo'] },
        { name: 'deploy', uid: 1001, groups: ['sudo'], password: 'december2026' },
        { name: 'shop', uid: 990, shell: SERVICE_SHELL, home: '/srv/shop' },
        { name: 'redis', uid: 991, shell: SERVICE_SHELL, home: '/var/lib/redis' },
      ],
      services: [
        { id: 'ssh', unit: 'ssh', description: 'OpenBSD Secure Shell server', files: [] },
        { id: 'nginx', unit: 'nginx', description: 'A high performance web server and a reverse proxy server', files: [] },
        { id: 'redis', unit: 'redis-server', description: 'Advanced key-value store', files: [] },
        { id: 'shop', unit: 'shop', description: 'Paperboat web shop', files: [] },
      ],
      redis: {
        'cart:1041': '{"items":[{"sku":"PEN-04","qty":2}]}',
        'cart:1042': '{"items":[{"sku":"NOTE-A5","qty":1},{"sku":"INK-BL","qty":3}]}',
        'cart:1043': '{"items":[{"sku":"CARD-XM","qty":12}]}',
        'session:7f3a': '{"user":"mia","role":"warehouse"}',
        'session:c91e': '{"user":"noor","role":"accounting","can":["refund","export"]}',
      },
      files: {
        '/etc/sudoers.d/ops': OPS_SUDO,
        '/home/ops/.ssh/authorized_keys': { content: authorized([KEYS.ops, 'ops@paperboat']), owner: 'ops', mode: 0o600 },
        '/home/deploy/.ssh/authorized_keys': { content: authorized([KEYS.ci, 'ci@paperboat']), owner: 'deploy', mode: 0o600 },
        '/etc/nginx/sites-enabled/shop': NGINX_SITE,
        '/etc/redis/redis.conf': { content: REDIS_CONF, group: 'redis', mode: 0o640 },
        '/etc/ssh/sshd_config': SSHD,
        '/srv/shop': { dir: true, owner: 'shop' },
        '/srv/shop/.env': { content: SHOP_ENV, owner: 'shop' },
        '/srv/shop/server.js': { content: "// The shop application. It listens on 127.0.0.1:3000 and keeps carts in Redis.\nrequire('./app').listen(process.env.PORT, '127.0.0.1');\n", owner: 'shop' },
        '/srv/shop/static/logo.svg': { content: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 24"><path d="M2 12h36l-6 9H8zM20 2l9 9H11z"/></svg>\n', owner: 'shop' },
        '/srv/shop/static/shop.css': { content: 'body { font-family: sans-serif; margin: 2rem auto; max-width: 40rem; }\n', owner: 'shop' },
        '/srv/shop/backups/users.sql': { content: USERS_SQL, owner: 'shop' },
        '/var/log/nginx/access.log': { content: '', owner: 'www-data', group: 'adm', mode: 0o640 },
        ...patch.files,
      },
    },
    START,
  );
}

function backup(patch: HostPatch): Host {
  return createHost(
    {
      id: 'backup',
      name: 'backup',
      domain: DOMAIN,
      ip: BACKUP,
      accounts: [
        { name: 'ops', uid: 1000, groups: ['adm', 'sudo'] },
        { name: 'mia', uid: 1002, password: MIA_PASSWORD },
      ],
      services: [{ id: 'ssh', unit: 'ssh', description: 'OpenBSD Secure Shell server', files: [] }],
      files: {
        '/etc/sudoers.d/ops': OPS_SUDO,
        '/home/ops/.ssh/authorized_keys': { content: authorized([KEYS.ops, 'ops@paperboat']), owner: 'ops', mode: 0o600 },
        '/home/mia/.ssh/authorized_keys': { content: authorized([KEYS.mia, 'mia@paperboat']), owner: 'mia', mode: 0o600 },
        '/home/mia/orders.csv': { content: 'order,customer,city,total\n20411,A. Tran,Da Nang,38.50\n20412,B. Okafor,Leeds,12.00\n20413,C. Lindqvist,Malmo,96.20\n', owner: 'mia', mode: 0o640 },
        '/etc/ssh/sshd_config': SSHD,
        '/etc/ssh/sshd_config.d/50-cloud-init.conf': 'PasswordAuthentication yes\n',
        '/srv/backups/orders-2025-11.csv': { content: 'order,total\n', mtime: START - 400 * DAY, mode: 0o640 },
        '/srv/backups/orders-2026-11.csv': { content: 'order,total\n', mtime: START - 24 * DAY, mode: 0o640 },
        ...patch.files,
      },
    },
    START,
  );
}

/** A fresh Paperboat with the learner sitting at the workbench. */
export function paperboat(patches: { workbench?: HostPatch; shop?: HostPatch; backup?: HostPatch } = {}, commands: Record<string, Command> = {}): Session {
  const hosts = [workbench(patches.workbench ?? {}), shop(patches.shop ?? {}), backup(patches.backup ?? {})];
  const world: World = { hosts: new Map(hosts.map((host) => [host.id, host])), now: START, facts: new Set(), scope: SCOPE };
  for (const host of hosts) {
    startServices(world, host);
    host.logins.push(...(patches[host.id as keyof typeof patches]?.logins ?? []));
  }
  return openRange(world, hosts[0], 'learner', commands);
}

export function hostOf(session: Session, id: 'workbench' | 'shop' | 'backup'): Host {
  const host = session.world.hosts.get(id);
  if (!host) throw new Error(`no host ${id}`);
  return host;
}

/** The client gives the learner the administrators' key, so that they can repair what they broke. */
export function giveOpsKey(session: Session): void {
  hostOf(session, 'workbench').fs.seed({
    [`${LEARNER_HOME}/.ssh/id_ed25519_ops`]: keyFile(KEYS.ops, 'learner'),
    [`${LEARNER_HOME}/.ssh/config`]: { content: 'Match user ops\n    IdentityFile ~/.ssh/id_ed25519_ops\n', owner: 'learner', mode: 0o600 },
  });
}

export const learnerKey = (key: string): Record<string, SeedFile> => ({ [`${LEARNER_HOME}/.ssh/id_ed25519`]: keyFile(key, 'learner') });

const fact = (name: string) => (session: Session) => session.world.facts.has(name);
export const happened = (...names: string[]) => (session: Session): boolean => names.some((name) => fact(name)(session));

/** Asks the shop for a page from the workbench, without leaving a trace. */
export function page(session: Session, target: string): HttpResult {
  return probeHttp(session.world, hostOf(session, 'workbench'), SHOP, 80, { method: 'GET', host: 'shop.paperboat.example', target, agent: 'check' });
}

export function pageStatus(session: Session, target: string): number {
  const result = page(session, target);
  return 'failure' in result ? 0 : result.response.status;
}

/** The administrators can still log in from the workbench with their key. */
export function opsCanLogIn(session: Session, id: 'shop' | 'backup'): boolean {
  const host = hostOf(session, id);
  return connect(session.world, hostOf(session, 'workbench'), host.ip, 22).state === 'open' && keyAccepted(host, 'ops', [publicKey(KEYS.ops).split(' ')[1]]);
}

export function keyWorks(session: Session, id: 'shop' | 'backup', user: string, key: string): boolean {
  return keyAccepted(hostOf(session, id), user, [publicKey(key).split(' ')[1]]);
}

/** Redis answers a machine on the network that knows no password, or one that is easy to guess. */
export function redisExposed(session: Session): boolean {
  const host = hostOf(session, 'shop');
  const from = hostOf(session, 'workbench');
  return listeners(host).some((listener) => {
    if (listener.protocol !== 'redis' || connect(session.world, from, SHOP, listener.port).state !== 'open') return false;
    const { password } = redisSettings(listener.service.loaded);
    return redisOpenTo(session.world, from, SHOP, listener.port) || (password !== null && password.length < 16);
  });
}
