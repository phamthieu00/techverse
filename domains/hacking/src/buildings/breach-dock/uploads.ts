import { L, type LocalizedText } from '@techverse/i18n';

/**
 * What happens to a file sent to an avatar form: is it accepted, under which
 * name and where is it written, and what does the server do when somebody asks
 * for it again. The club pages run on Apache with
 * `AddHandler application/x-httpd-php .php`, which executes every file that has
 * `.php` anywhere among its extensions.
 */

export type Kind = 'jpeg' | 'png' | 'svg' | 'text';

export interface Upload {
  id: string;
  /** File name as the client sent it. */
  name: string;
  /** Content-Type as the client sent it. */
  declared: string;
  /** What the first bytes look like. */
  magic: Kind;
  /** What an image library makes of the whole file; `text` when it cannot decode it. */
  decodes: Kind;
  /** PHP code somewhere in the bytes. */
  php: boolean;
  /** A script a browser would run if the file is opened as a page. */
  browserScript: boolean;
  sender: 'customer' | 'attacker';
  about: LocalizedText;
}

export const UPLOADS: Upload[] = [
  { id: 'holiday', name: 'holiday.jpg', declared: 'image/jpeg', magic: 'jpeg', decodes: 'jpeg', php: false, browserScript: false, sender: 'customer', about: L('A real photo.', 'Một tấm ảnh thật.') },
  { id: 'logo', name: 'logo.png', declared: 'image/png', magic: 'png', decodes: 'png', php: false, browserScript: false, sender: 'customer', about: L('A real PNG.', 'Một file PNG thật.') },
  { id: 'double', name: 'avatar.php.jpg', declared: 'image/jpeg', magic: 'jpeg', decodes: 'text', php: true, browserScript: false, sender: 'attacker', about: L('Three bytes that look like a JPEG, followed by PHP code. Two extensions.', 'Ba byte trông như JPEG, theo sau là mã PHP. Hai phần mở rộng.') },
  { id: 'badge', name: 'badge.svg', declared: 'image/svg+xml', magic: 'svg', decodes: 'svg', php: false, browserScript: true, sender: 'attacker', about: L('An SVG with a script element inside.', 'Một file SVG có thẻ script bên trong.') },
  { id: 'traversal', name: '../theme/logo.png', declared: 'image/png', magic: 'png', decodes: 'png', php: false, browserScript: false, sender: 'attacker', about: L('A perfectly good PNG. The file name is the attack.', 'Một file PNG hoàn toàn hợp lệ. Đòn tấn công nằm ở tên file.') },
  { id: 'polyglot', name: 'sunset.php', declared: 'image/jpeg', magic: 'jpeg', decodes: 'jpeg', php: true, browserScript: false, sender: 'attacker', about: L('A real photo with PHP code in its comment field: valid as both.', 'Một tấm ảnh thật có mã PHP trong trường comment: hợp lệ theo cả hai nghĩa.') },
];

export const CHECKS = ['content-type', 'block-php', 'allow-extension', 'magic', 'decode', 'reencode'] as const;
export type Check = (typeof CHECKS)[number];
export const NAMES = ['original', 'basename', 'random'] as const;
export type Naming = (typeof NAMES)[number];
export const STORES = ['webroot', 'media'] as const;
export type Store = (typeof STORES)[number];

export interface UploadPolicy {
  check: Check;
  naming: Naming;
  store: Store;
}

export const WEB_ROOT = '/srv/club/public';
export const FOLDER: Record<Store, string> = { webroot: `${WEB_ROOT}/avatars`, media: '/srv/club/media' };

const TYPE: Record<string, { extension: string; kind: Kind }> = { 'image/jpeg': { extension: 'jpg', kind: 'jpeg' }, 'image/png': { extension: 'png', kind: 'png' }, 'image/svg+xml': { extension: 'svg', kind: 'svg' } };
const EXTENSION: Partial<Record<Kind, string>> = { jpeg: 'jpg', png: 'png', svg: 'svg' };

const lastExtension = (name: string) => /\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase() ?? '';
const isPhoto = (kind: Kind) => kind === 'jpeg' || kind === 'png';

export function accepts(check: Check, file: Upload): boolean {
  switch (check) {
    case 'content-type':
      return file.declared.startsWith('image/');
    case 'block-php':
      return lastExtension(file.name) !== 'php';
    case 'allow-extension':
      return ['jpg', 'jpeg', 'png'].includes(lastExtension(file.name));
    case 'magic':
      return isPhoto(file.magic);
    case 'decode':
    case 'reencode':
      return isPhoto(file.decodes);
  }
}

/** The extension the server itself would choose, from whatever its check has established. */
function chosenExtension(check: Check, file: Upload): string {
  if (check === 'content-type') return TYPE[file.declared]?.extension ?? 'bin';
  if (check === 'block-php' || check === 'allow-extension') return lastExtension(file.name);
  return EXTENSION[check === 'magic' ? file.magic : file.decodes] ?? 'bin';
}

export function normalize(path: string): string {
  const parts: string[] = [];
  for (const part of path.split('/')) {
    if (part === '..') parts.pop();
    else if (part !== '' && part !== '.') parts.push(part);
  }
  return `/${parts.join('/')}`;
}

/** Stand-in for a random identifier: fixed per file, so that every run is the same. */
const RANDOM: Record<string, string> = { holiday: '7f3a91c2', logo: 'b05e6d18', double: '2c94f7a0', badge: 'e81b3d57', traversal: '49d0a6cf', polyglot: '1a6cf2be' };

export interface StoredFile {
  path: string;
  /** Whose bytes are there now. */
  source: Upload;
  php: boolean;
  isPicture: boolean;
}

export type Delivery = 'picture' | 'not-a-picture' | 'runs-on-server' | 'runs-in-browser';

export interface UploadResult {
  file: Upload;
  accepted: boolean;
  path: string | null;
  outsideFolder: boolean;
  /** The upload whose file was replaced by this one. */
  replaced: string | null;
  delivery: Delivery | null;
}

const executes = (path: string) => path.startsWith(`${WEB_ROOT}/`) && path.slice(path.lastIndexOf('/') + 1).split('.').slice(1).includes('php');

export interface GauntletResult {
  results: UploadResult[];
  /** Every file on disk once all six uploads were handled. */
  disk: Map<string, StoredFile>;
}

export function runGauntlet(policy: UploadPolicy): GauntletResult {
  const disk = new Map<string, StoredFile>();
  const folder = FOLDER[policy.store];
  const results: UploadResult[] = [];
  for (const file of UPLOADS) {
    if (!accepts(policy.check, file)) {
      results.push({ file, accepted: false, path: null, outsideFolder: false, replaced: null, delivery: null });
      continue;
    }
    const base = file.name.slice(file.name.lastIndexOf('/') + 1);
    const name = policy.naming === 'original' ? file.name : policy.naming === 'basename' ? base : `${RANDOM[file.id]}.${chosenExtension(policy.check, file)}`;
    const path = normalize(`${folder}/${name}`);
    const php = file.php && policy.check !== 'reencode';
    const replaced = disk.get(path)?.source.id ?? null;
    disk.set(path, { path, source: file, php, isPicture: isPhoto(file.decodes) });
    const delivery: Delivery = php && executes(path) ? 'runs-on-server' : file.browserScript ? 'runs-in-browser' : isPhoto(file.decodes) ? 'picture' : 'not-a-picture';
    results.push({ file, accepted: true, path, outsideFolder: !path.startsWith(`${folder}/`), replaced, delivery });
  }
  return { results, disk };
}

/** What a customer gets when they look at their own avatar after everybody has uploaded. */
export function customerSeesOwnPicture(gauntlet: GauntletResult, id: string): boolean {
  const result = gauntlet.results.find((candidate) => candidate.file.id === id);
  if (!result?.accepted || result.path === null) return false;
  return gauntlet.disk.get(result.path)?.source.id === id && result.delivery === 'picture';
}

/** Files with PHP code left in them that lie inside the document root, one configuration mistake away from running. */
export function codeInWebRoot(gauntlet: GauntletResult): StoredFile[] {
  return [...gauntlet.disk.values()].filter((stored) => stored.php && stored.path.startsWith(`${WEB_ROOT}/`));
}
