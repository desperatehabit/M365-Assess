// Short-lived in-memory TTL cache with in-flight request coalescing for live
// directory reads (groups, users). Keeps objects purely in process memory (never
// written to disk) so switching pages or opening pickers avoids spawning a cold
// PowerShell worker repeatedly, while mutations immediately invalidate the tenant.

export const DEFAULT_DIRECTORY_CACHE_TTL_MS = 2 * 60 * 1000;

export interface DirectoryCacheOptions {
  /** Entry lifetime in milliseconds. Set to 0 to disable caching. Defaults to 2 minutes. */
  readonly ttlMs?: number;
  /** Monotonic millisecond clock; injectable for tests. */
  readonly now?: () => number;
}

interface CacheEntry<T> {
  readonly value: T;
  readonly expiresAt: number;
}

function compositeKey(tenantId: string, key: string): string {
  return `${tenantId}\u0000${key}`;
}

export class DirectoryCache<T = unknown> {
  readonly ttlMs: number;
  private readonly now: () => number;
  private readonly entries = new Map<string, CacheEntry<T>>();
  private readonly inflight = new Map<string, Promise<T>>();
  private readonly tenantGeneration = new Map<string, number>();

  constructor(options: DirectoryCacheOptions = {}) {
    const ttlMs = options.ttlMs ?? DEFAULT_DIRECTORY_CACHE_TTL_MS;
    if (!Number.isFinite(ttlMs) || ttlMs < 0) {
      throw new RangeError("ttlMs must be a non-negative finite number");
    }
    this.ttlMs = ttlMs;
    this.now = options.now ?? Date.now;
  }

  get(tenantId: string, key: string): T | undefined {
    if (this.ttlMs === 0) return undefined;
    const fullKey = compositeKey(tenantId, key);
    const entry = this.entries.get(fullKey);
    if (entry === undefined) return undefined;
    if (entry.expiresAt <= this.now()) {
      this.entries.delete(fullKey);
      return undefined;
    }
    return entry.value;
  }

  set(tenantId: string, key: string, value: T): void {
    if (this.ttlMs === 0) return;
    this.entries.set(compositeKey(tenantId, key), {
      value,
      expiresAt: this.now() + this.ttlMs,
    });
  }

  async getOrLoad(tenantId: string, key: string, load: () => Promise<T>): Promise<T> {
    const cached = this.get(tenantId, key);
    if (cached !== undefined) return cached;

    const fullKey = compositeKey(tenantId, key);
    const pending = this.inflight.get(fullKey);
    if (pending !== undefined) return pending;

    const generation = this.tenantGeneration.get(tenantId) ?? 0;
    const promise = load()
      .then((value) => {
        if (this.ttlMs > 0 && (this.tenantGeneration.get(tenantId) ?? 0) === generation) {
          this.set(tenantId, key, value);
        }
        return value;
      })
      .finally(() => {
        if (this.inflight.get(fullKey) === promise) {
          this.inflight.delete(fullKey);
        }
      });

    this.inflight.set(fullKey, promise);
    return promise;
  }

  invalidateTenant(tenantId: string): void {
    this.tenantGeneration.set(tenantId, (this.tenantGeneration.get(tenantId) ?? 0) + 1);
    const prefix = `${tenantId}\u0000`;
    for (const fullKey of [...this.entries.keys()]) {
      if (fullKey.startsWith(prefix)) {
        this.entries.delete(fullKey);
      }
    }
    for (const fullKey of [...this.inflight.keys()]) {
      if (fullKey.startsWith(prefix)) {
        this.inflight.delete(fullKey);
      }
    }
  }

  clear(): void {
    this.entries.clear();
    this.inflight.clear();
    this.tenantGeneration.clear();
  }
}
