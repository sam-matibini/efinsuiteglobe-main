import { lazy, type ComponentType, type LazyExoticComponent } from "react";

/**
 * Route chunks are content-hashed. After a new deployment, a tab that was
 * opened on the previous build still asks for the old file names, which no
 * longer exist (the server answers 404). A plain React.lazy() then rejects,
 * caches the rejection, and the page stays blank until a hard refresh.
 *
 * lazyWithRetry retries the import, and if the chunk is really gone it does a
 * single full reload so the browser picks up the new build. A sessionStorage
 * guard prevents reload loops if the failure has some other cause.
 */

const RELOAD_KEY = "chunk-reload-at";
const RELOAD_GUARD_MS = 30_000;

export function isChunkLoadError(error: unknown): boolean {
  if (!error) return false;
  const e = error as { name?: string; message?: string };
  const msg = `${e.name ?? ""} ${e.message ?? String(error)}`;
  return /Failed to fetch dynamically imported module|error loading dynamically imported module|Importing a module script failed|ChunkLoadError|Loading chunk [\w-]+ failed|Unable to preload CSS/i.test(
    msg,
  );
}

/** Reload once per guard window. Returns true if a reload was started. */
export function reloadForNewBuild(): boolean {
  try {
    const last = Number(sessionStorage.getItem(RELOAD_KEY) || 0);
    if (Date.now() - last < RELOAD_GUARD_MS) return false;
    sessionStorage.setItem(RELOAD_KEY, String(Date.now()));
  } catch {
    // sessionStorage unavailable — still reload, the browser will not loop
    // because the fresh page gets the new chunk names.
  }
  window.location.reload();
  return true;
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function importWithRetry<T>(
  factory: () => Promise<T>,
  retries = 2,
  delayMs = 400,
): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      return await factory();
    } catch (error) {
      lastError = error;
      // Only network/chunk problems are worth retrying; a real code error
      // inside the module would fail the same way every time.
      if (!isChunkLoadError(error)) throw error;
      if (attempt < retries) await wait(delayMs * (attempt + 1));
    }
  }
  if (isChunkLoadError(lastError) && reloadForNewBuild()) {
    // Keep Suspense showing its fallback while the page reloads.
    return new Promise<T>(() => {});
  }
  throw lastError;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- matches React.lazy's own signature
export type PreloadableComponent<T extends ComponentType<any>> = LazyExoticComponent<T> & {
  preload: () => Promise<unknown>;
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- matches React.lazy's own signature
export function lazyWithRetry<T extends ComponentType<any>>(
  factory: () => Promise<{ default: T }>,
): PreloadableComponent<T> {
  let pending: Promise<{ default: T }> | null = null;
  const load = () => {
    if (!pending) {
      pending = importWithRetry(factory).catch((err) => {
        // Don't cache a failure: the next attempt should try again.
        pending = null;
        throw err;
      });
    }
    return pending;
  };
  const Component = lazy(load) as PreloadableComponent<T>;
  Component.preload = load;
  return Component;
}
