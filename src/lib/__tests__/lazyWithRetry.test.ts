import { describe, it, expect, vi, beforeEach } from "vitest";
import { importWithRetry, isChunkLoadError, reloadForNewBuild } from "@/lib/lazyWithRetry";
import { preloadRoute, registerRoutePreloads } from "@/lib/routePreload";

const chunkError = () =>
  new TypeError("Failed to fetch dynamically imported module: https://x/assets/Page-abc.js");

describe("isChunkLoadError", () => {
  it("recognises browser chunk-load messages", () => {
    expect(isChunkLoadError(chunkError())).toBe(true);
    expect(isChunkLoadError(new TypeError("Importing a module script failed."))).toBe(true);
    expect(isChunkLoadError(new Error("error loading dynamically imported module"))).toBe(true);
    expect(isChunkLoadError(new Error("Unable to preload CSS for /assets/a.css"))).toBe(true);
  });
  it("ignores ordinary errors", () => {
    expect(isChunkLoadError(new Error("Cannot read properties of undefined"))).toBe(false);
    expect(isChunkLoadError(null)).toBe(false);
  });
});

describe("importWithRetry", () => {
  let reload: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    sessionStorage.clear();
    reload = vi.fn();
    Object.defineProperty(window, "location", { value: { ...window.location, reload }, writable: true });
  });

  it("recovers when a retry succeeds", async () => {
    const factory = vi.fn().mockRejectedValueOnce(chunkError()).mockResolvedValue({ default: "Page" });
    await expect(importWithRetry(factory, 2, 1)).resolves.toEqual({ default: "Page" });
    expect(factory).toHaveBeenCalledTimes(2);
    expect(reload).not.toHaveBeenCalled();
  });

  it("reloads once when the chunk is gone after a deployment", async () => {
    const factory = vi.fn().mockRejectedValue(chunkError());
    const p = importWithRetry(factory, 2, 1);
    await new Promise((r) => setTimeout(r, 20));
    expect(factory).toHaveBeenCalledTimes(3);
    expect(reload).toHaveBeenCalledTimes(1);
    // stays pending so Suspense keeps its fallback during the reload
    const state = await Promise.race([p.then(() => "settled", () => "settled"), Promise.resolve("pending")]);
    expect(state).toBe("pending");
  });

  it("does not loop: a second failure inside the guard window throws instead", async () => {
    expect(reloadForNewBuild()).toBe(true);
    const factory = vi.fn().mockRejectedValue(chunkError());
    await expect(importWithRetry(factory, 0, 1)).rejects.toThrow(/dynamically imported module/);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("does not retry real code errors", async () => {
    const factory = vi.fn().mockRejectedValue(new Error("boom"));
    await expect(importWithRetry(factory, 2, 1)).rejects.toThrow("boom");
    expect(factory).toHaveBeenCalledTimes(1);
  });
});

describe("preloadRoute", () => {
  it("loads a registered route once, ignoring query strings", async () => {
    const load = vi.fn().mockResolvedValue({});
    registerRoutePreloads({ "/sales/products": load });
    preloadRoute("/sales/products?tab=1");
    preloadRoute("/sales/products");
    preloadRoute("/unknown");
    expect(load).toHaveBeenCalledTimes(1);
  });
  it("tries again after a failed preload", async () => {
    const load = vi.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValue({});
    registerRoutePreloads({ "/bills": load });
    preloadRoute("/bills");
    await new Promise((r) => setTimeout(r, 0));
    preloadRoute("/bills");
    expect(load).toHaveBeenCalledTimes(2);
  });
});
