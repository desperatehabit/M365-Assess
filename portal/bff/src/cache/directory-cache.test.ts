import { describe, expect, it, vi } from "vitest";
import { DirectoryCache } from "./directory-cache.js";

describe("DirectoryCache", () => {
  it("returns cached values within TTL and expires after TTL", async () => {
    let clock = 1_000;
    const cache = new DirectoryCache<string>({ ttlMs: 5_000, now: () => clock });
    const load = vi.fn(async () => "value-1");

    expect(await cache.getOrLoad("t-1", "k", load)).toBe("value-1");
    expect(await cache.getOrLoad("t-1", "k", load)).toBe("value-1");
    expect(load).toHaveBeenCalledTimes(1);

    clock += 5_001;
    load.mockResolvedValueOnce("value-2");
    expect(await cache.getOrLoad("t-1", "k", load)).toBe("value-2");
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("coalesces concurrent in-flight requests for the same tenant and key", async () => {
    let resolveLoad!: (value: string) => void;
    const load = vi.fn(
      () =>
        new Promise<string>((resolve) => {
          resolveLoad = resolve;
        }),
    );
    const cache = new DirectoryCache<string>({ ttlMs: 60_000 });

    const p1 = cache.getOrLoad("t-1", "k", load);
    const p2 = cache.getOrLoad("t-1", "k", load);
    expect(load).toHaveBeenCalledTimes(1);

    resolveLoad("shared");
    expect(await Promise.all([p1, p2])).toEqual(["shared", "shared"]);
  });

  it("invalidates only the target tenant and ignores stale in-flight writes", async () => {
    let resolveStale!: (value: string) => void;
    const cache = new DirectoryCache<string>({ ttlMs: 60_000 });
    cache.set("t-other", "k", "keep-me");

    const stalePromise = cache.getOrLoad(
      "t-1",
      "k",
      () =>
        new Promise<string>((resolve) => {
          resolveStale = resolve;
        }),
    );

    // A write happens while the earlier read is still in flight.
    cache.invalidateTenant("t-1");
    resolveStale("stale-value");
    await stalePromise;

    // The stale read must not have been stored, and t-other must remain cached.
    expect(cache.get("t-1", "k")).toBeUndefined();
    expect(cache.get("t-other", "k")).toBe("keep-me");
  });

  it("does not cache failures", async () => {
    const cache = new DirectoryCache<string>({ ttlMs: 60_000 });
    const load = vi.fn().mockRejectedValueOnce(new Error("boom")).mockResolvedValueOnce("ok");

    await expect(cache.getOrLoad("t-1", "k", load)).rejects.toThrow("boom");
    expect(await cache.getOrLoad("t-1", "k", load)).toBe("ok");
    expect(load).toHaveBeenCalledTimes(2);
  });
});
