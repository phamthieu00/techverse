import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { recover, watchForMissingFiles } from './stale';

const CHUNK = `${window.location.origin}/assets/ops-room-old.js`;
const missing = new TypeError(`Failed to fetch dynamically imported module: ${CHUNK}`);
const answer = (ok = true) => ({ ok, arrayBuffer: async () => new ArrayBuffer(0) }) as Response;

let server: ReturnType<typeof vi.fn<(url: string, options?: RequestInit) => Promise<Response>>>;

beforeEach(() => {
  sessionStorage.clear();
  document.head.innerHTML = '';
  server = vi.fn(async () => answer());
  vi.stubGlobal('fetch', server);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('a file that does not arrive', () => {
  it('loads the page again, after asking the server about every copy that may be wrong', async () => {
    document.head.innerHTML = '<link rel="modulepreload" href="/assets/runbooks.js"><link rel="stylesheet" href="https://elsewhere.example/a.css">';
    const reload = vi.fn();
    expect(await recover(missing, reload)).toBe(true);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(server.mock.calls.map(([url, options]) => [url, options?.cache])).toEqual([
      ['/', 'no-store'],
      [`${window.location.origin}/assets/runbooks.js`, 'no-cache'],
      [CHUNK, 'no-cache'],
    ]);
  });

  it('never goes round in circles, but helps again with a later release', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const reload = vi.fn();
    await recover(missing, reload);
    vi.advanceTimersByTime(5000);
    expect(await recover(missing, reload)).toBe(false);
    vi.advanceTimersByTime(60_000);
    expect(await recover(missing, reload)).toBe(true);
    expect(reload).toHaveBeenCalledTimes(2);
  });

  it('reloads once when several files are missing at the same time', async () => {
    const reload = vi.fn();
    await Promise.all([recover(missing, reload), recover(missing, reload), recover(missing, reload)]);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('leaves the page alone without a connection, and tries again once it is back', async () => {
    const reload = vi.fn();
    server.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    expect(await recover(missing, reload)).toBe(false);
    server.mockResolvedValueOnce(answer(false));
    expect(await recover(missing, reload)).toBe(false);
    expect(reload).not.toHaveBeenCalled();
    expect(await recover(missing, reload)).toBe(true);
  });

  it('is noticed through the event that Vite sends', async () => {
    server.mockRejectedValue(new TypeError('Failed to fetch'));
    watchForMissingFiles();
    window.dispatchEvent(Object.assign(new Event('vite:preloadError'), { payload: missing }));
    await vi.waitFor(() => expect(server).toHaveBeenCalledTimes(1));
  });
});
