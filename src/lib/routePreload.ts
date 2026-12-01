/**
 * Lets navigation UI (the sidebar) start downloading a page's code when the
 * user points at its link, so the page is usually ready by the time they
 * click. App.tsx registers the route → loader map at start-up; this module
 * has no imports so the sidebar can use it without a circular dependency.
 */
type Loader = () => Promise<unknown>;

const loaders = new Map<string, Loader>();
const started = new Set<string>();

export function registerRoutePreloads(map: Record<string, Loader>) {
  for (const [path, load] of Object.entries(map)) loaders.set(path, load);
}

export function preloadRoute(href: string | undefined) {
  if (!href) return;
  const path = href.split(/[?#]/)[0];
  if (started.has(path)) return;
  const load = loaders.get(path);
  if (!load) return;
  started.add(path);
  load().catch(() => {
    // Let a later hover or the real navigation try again.
    started.delete(path);
  });
}
