import type { Labels, Selector } from './types';

/** Quantities, percentages, ages and the small deterministic stand-ins for randomness. */

const HOUR = 3_600_000;
/** The lab clock shows local time; the Kubernetes API speaks UTC, seven hours behind. */
const OFFSET = 7 * HOUR;

export const iso = (now: number): string => new Date(now - OFFSET).toISOString().replace('.000', '').replace(/\.\d+Z$/, 'Z');
export const fromIso = (text: string | undefined): number => (text ? Date.parse(text) + OFFSET : 0);

/** `250m`, `1`, `0.5` in millicores; NaN when it is no CPU quantity. */
export function cpuM(text: string | number | undefined): number {
  if (text === undefined) return 0;
  const match = /^(\d+(?:\.\d+)?)(m?)$/.exec(String(text).trim());
  return match ? Math.round(Number(match[1]) * (match[2] ? 1 : 1000)) : NaN;
}

const BINARY: Record<string, number> = { '': 1 / 1_048_576, Ki: 1 / 1024, Mi: 1, Gi: 1024, Ti: 1_048_576, k: 1000 / 1_048_576, M: 1e6 / 1_048_576, G: 1e9 / 1_048_576, T: 1e12 / 1_048_576, m: 1 / 1_048_576_000 };

/** `256Mi`, `1Gi`, `128M` in MiB; NaN when it is no memory quantity. */
export function memMi(text: string | number | undefined): number {
  if (text === undefined) return 0;
  const match = /^(\d+(?:\.\d+)?)(Ki|Mi|Gi|Ti|k|M|G|T|m)?$/.exec(String(text).trim());
  return match ? Number(match[1]) * BINARY[match[2] ?? ''] : NaN;
}

export const showCpu = (milli: number): string => (milli % 1000 === 0 ? String(milli / 1000) : `${Math.round(milli)}m`);
export const showMem = (mi: number): string => (mi > 0 && mi % 1024 === 0 ? `${mi / 1024}Gi` : `${Math.round(mi)}Mi`);

/** kubectl's age: `45s`, `3m12s`, `17m`, `5h22m`, `2d4h`, `38d`. */
export function age(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  if (seconds < 120) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 10) return seconds % 60 === 0 ? `${minutes}m` : `${minutes}m${seconds % 60}s`;
  if (minutes < 180) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 8) return minutes % 60 === 0 ? `${hours}h` : `${hours}h${minutes % 60}m`;
  if (hours < 48) return `${hours}h`;
  const days = Math.floor(hours / 24);
  if (days < 8) return hours % 24 === 0 ? `${days}d` : `${days}d${hours % 24}h`;
  return days < 730 ? `${days}d` : `${Math.floor(days / 365)}y${days % 365}d`;
}

/** `25%` of `total`, or the number itself. */
export function share(value: number | string | undefined, total: number, fallback: number | string, up: boolean): number {
  const text = String(value ?? fallback);
  if (!text.endsWith('%')) return Number(text) || 0;
  const exact = (Number(text.slice(0, -1)) * total) / 100;
  return up ? Math.ceil(exact) : Math.floor(exact);
}

export function hash(text: string): number {
  let state = 2166136261;
  for (let i = 0; i < text.length; i++) state = Math.imul(state ^ text.charCodeAt(i), 16777619) >>> 0;
  return state;
}

const SAFE = 'bcdfghjklmnpqrstvwxz2456789';
/** Letters and digits as Kubernetes picks them for generated names. */
export function token(seed: string, length: number): string {
  let state = hash(seed) || 1;
  let out = '';
  for (let i = 0; i < length; i++) {
    state = (Math.imul(state ^ (state >>> 15), 2246822507) + 3266489909) >>> 0;
    out += SAFE[(state >>> 8) % SAFE.length];
  }
  return out;
}

export function uuid(seed: string): string {
  const hex = [0, 1, 2, 3].map((part) => hash(`${seed}/${part}`).toString(16).padStart(8, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

/** A 64-digit hexadecimal id, as images and containers have. */
export const digest = (seed: string): string => Array.from({ length: 8 }, (_, part) => hash(`${part}:${seed}`).toString(16).padStart(8, '0')).join('');

/** A stable text for any value, whatever the order of its keys. */
export function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    return `{${Object.entries(value).filter(([, entry]) => entry !== undefined).sort(([a], [b]) => (a < b ? -1 : 1)).map(([key, entry]) => `${key}:${canonical(entry)}`).join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

export const clone = <T>(value: T): T => structuredClone(value);

export function encode(text: string): string {
  return btoa(String.fromCharCode(...new TextEncoder().encode(text)));
}

/** Decodes base64 to text; `null` when it is no base64. */
export function decode(text: string): string | null {
  try {
    return new TextDecoder().decode(Uint8Array.from(atob(text.trim()), (char) => char.charCodeAt(0)));
  } catch {
    return null;
  }
}

// --- Selectors -----------------------------------------------------------------

export function matches(selector: Selector | undefined, labels: Labels | undefined): boolean {
  if (!selector) return false;
  const has = labels ?? {};
  return (
    Object.entries(selector.matchLabels ?? {}).every(([key, value]) => has[key] === String(value)) &&
    (selector.matchExpressions ?? []).every(({ key, operator, values = [] }) => {
      if (operator === 'In') return values.includes(has[key]);
      if (operator === 'NotIn') return !values.includes(has[key]);
      return operator === 'Exists' ? key in has : operator === 'DoesNotExist' ? !(key in has) : false;
    })
  );
}

/** Parses `app=api,tier in (web, api),!legacy`; `null` when it cannot be read. */
export function parseSelector(text: string): ((labels: Labels | undefined) => boolean) | null {
  const tests: ((labels: Labels) => boolean)[] = [];
  for (const raw of text.split(/,(?![^(]*\))/)) {
    const part = raw.trim();
    if (part === '') continue;
    const set = /^([\w./-]+)\s+(in|notin)\s+\(([^)]*)\)$/.exec(part);
    const equal = /^([\w./-]+)\s*(==|=|!=)\s*([\w.-]*)$/.exec(part);
    const exists = /^(!?)([\w./-]+)$/.exec(part);
    if (set) {
      const values = set[3].split(',').map((value) => value.trim());
      tests.push((labels) => values.includes(labels[set[1]]) === (set[2] === 'in'));
    } else if (equal) tests.push((labels) => (labels[equal[1]] === equal[3]) === (equal[2] !== '!='));
    else if (exists) tests.push((labels) => exists[2] in labels === (exists[1] === ''));
    else return null;
  }
  return (labels) => tests.every((test) => test(labels ?? {}));
}

export const showSelector = (selector: Selector | undefined): string => {
  const parts = [
    ...Object.entries(selector?.matchLabels ?? {}).map(([key, value]) => `${key}=${value}`),
    ...(selector?.matchExpressions ?? []).map(({ key, operator, values }) => (values ? `${key} ${operator.toLowerCase()} (${values.join(',')})` : operator === 'Exists' ? key : `!${key}`)),
  ];
  return parts.length > 0 ? parts.join(',') : '<none>';
};
