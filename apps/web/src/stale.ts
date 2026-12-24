/**
 * The content of a building is a file of its own, fetched when somebody walks
 * in. A page that was opened before a release still asks for the files of the
 * old release, and those are gone. Only loading the page again helps, so that
 * is what happens here, once. When the app cannot even start, the script in
 * index.html does the same.
 */

const RELOADED_AT = 'techverse.reloaded-at';
/** A page that has just been loaded again and still fails has another problem. Never go round in circles. */
const PAUSE = 60_000;
const PATIENCE = 8000;

let busy = false;

/** The files the browser may have a wrong copy of: early releases could leave HTML in its cache under these names. */
function suspects(error: unknown): string[] {
  const links = [...document.querySelectorAll<HTMLLinkElement>('link[rel="modulepreload"], link[rel="stylesheet"]')].map((link) => link.href);
  const named = /https?:\/\/\S+/.exec(String(error));
  return [...new Set([...links, ...(named ?? [])])].filter((url) => url.startsWith(window.location.origin));
}

/** Loads the page again if that can help. Says whether it did. */
export async function recover(error: unknown, reload: () => void = () => window.location.reload()): Promise<boolean> {
  if (busy) return false;
  busy = true;
  try {
    // Without a connection a reload would take away even what is on the screen.
    const page = await fetch(import.meta.env.BASE_URL, { cache: 'no-store', signal: AbortSignal.timeout(PATIENCE) });
    if (!page.ok) return false;
    // `no-cache` asks the server whether the stored copy is right, and replaces it if not.
    await Promise.allSettled(suspects(error).map(async (url) => (await fetch(url, { cache: 'no-cache', signal: AbortSignal.timeout(PATIENCE) })).arrayBuffer()));
    // Checked only now: with right copies in place, the button in the message works even when this does not reload.
    if (Date.now() - Number(sessionStorage.getItem(RELOADED_AT) ?? 0) < PAUSE) return false;
    sessionStorage.setItem(RELOADED_AT, String(Date.now()));
    reload();
    return true;
  } catch {
    // Offline, or a browser that lets us remember nothing: stay, the view itself says what is wrong.
    return false;
  } finally {
    busy = false;
  }
}

/** Vite sends this event whenever a file that is loaded on demand does not arrive. */
export function watchForMissingFiles(): void {
  window.addEventListener('vite:preloadError', (event) => void recover(event.payload));
}
