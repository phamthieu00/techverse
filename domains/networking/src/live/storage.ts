/** Reading and writing JSON where the browser may refuse. Without storage everything still works; it only starts fresh after a reload. */

export function read<T>(store: () => Storage, key: string): T | null {
  try {
    return JSON.parse(store().getItem(key) ?? 'null') as T | null;
  } catch {
    return null;
  }
}

/** Says whether it worked: private windows and full disks say no. */
export function write(store: () => Storage, key: string, value: unknown): boolean {
  try {
    if (value === null) store().removeItem(key);
    else store().setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

export const tab = (): Storage => sessionStorage;
export const browser = (): Storage => localStorage;
