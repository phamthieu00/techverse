import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import html from '../index.html?raw';

/** The script in index.html that helps when the app cannot start. It has no module to import, so it is run as it is. */
const guard = /<script>([\s\S]*?)<\/script>/.exec(html)![1]!;

const PAGE = '<script type="module" src="/assets/index-new.js"></script><link rel="modulepreload" href="/assets/react.js"><link rel="stylesheet" href="/assets/index.css">';
const page = () => new Response(PAGE, { headers: { 'content-type': 'text/html' } });
const script = () => new Response('', { headers: { 'content-type': 'application/javascript' } });
/** What Pages sent for a new file while it was still changing over: the start page, with status 200. */
const wrong = () => new Response('<!doctype html>', { headers: { 'content-type': 'text/html; charset=utf-8' } });

let server: ReturnType<typeof vi.fn<(url: string, options: RequestInit) => Promise<Response>>>;
let reload: ReturnType<typeof vi.fn<() => void>>;
let stop: () => void;

function open() {
  const add = vi.spyOn(window, 'addEventListener');
  new Function('location', guard)({ href: `${window.location.origin}/d/devops`, origin: window.location.origin, reload });
  const [type, listener, capture] = add.mock.calls[0]!;
  add.mockRestore();
  stop = () => window.removeEventListener(type, listener as EventListener, capture);
}
const fail = (selector: string) => document.querySelector(selector)!.dispatchEvent(new Event('error'));
const files = () => server.mock.calls.map(([url]) => url).filter((url) => url.includes('/assets/'));

beforeEach(() => {
  vi.useFakeTimers();
  sessionStorage.clear();
  document.body.innerHTML = '<div id="root"></div><img><script src="/assets/index-old.js" type="text/plain"></script>';
  server = vi.fn(async (url) => (url.includes('/assets/') ? script() : page()));
  vi.stubGlobal('fetch', server);
  reload = vi.fn();
  open();
});
afterEach(() => {
  stop();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('an app that cannot start', () => {
  it('gets right copies of what the current page needs, and loads the page again', async () => {
    fail('script');
    await vi.advanceTimersByTimeAsync(0);
    expect(server.mock.calls.map(([url, options]) => [url.replace(window.location.origin, ''), options.cache])).toEqual([
      ['/d/devops', 'no-store'],
      ['/assets/index-new.js', 'no-cache'],
      ['/assets/react.js', 'no-cache'],
      ['/assets/index.css', 'no-cache'],
    ]);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(document.querySelector('[role=alert]')).toBeNull();
  });

  it('waits while the server still sends the wrong file, and says so in both languages', async () => {
    let settled = false;
    server.mockImplementation(async (url) => (url.includes('/assets/') ? (settled ? script() : wrong()) : page()));
    fail('script');
    await vi.advanceTimersByTimeAsync(12_000);
    expect(reload).not.toHaveBeenCalled();
    expect(document.querySelector('[role=alert]')?.textContent).toMatch(/Reload it in a moment[\s\S]*Hãy tải lại sau giây lát/);
    settled = true;
    await vi.advanceTimersByTimeAsync(5000);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('does not go round in circles: soon after a reload it leaves the choice to the reader', async () => {
    sessionStorage.setItem('techverse.reloaded-at', String(Date.now() - 5000));
    fail('script');
    await vi.advanceTimersByTimeAsync(120_000);
    expect(reload).not.toHaveBeenCalled();
    document.querySelector('button')!.click();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('gives up after two minutes instead of asking for ever', async () => {
    server.mockRejectedValue(new TypeError('Failed to fetch'));
    fail('script');
    await vi.advanceTimersByTimeAsync(600_000);
    expect(server).toHaveBeenCalledTimes(24);
    expect(document.querySelector('[role=alert]')).not.toBeNull();
  });

  it('stays out of the way of a picture that fails, and of an app that runs', async () => {
    fail('img');
    document.getElementById('root')!.textContent = 'the map';
    fail('script');
    await vi.advanceTimersByTimeAsync(10_000);
    expect(files()).toEqual([]);
    expect(reload).not.toHaveBeenCalled();
  });
});
