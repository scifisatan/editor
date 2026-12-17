/**
 * Generic LRU cache with explicit resource disposal and optional weight
 * budgeting (e.g. byte size of decoded ImageBitmaps) so native memory is
 * bounded and released deterministically.
 */
export class LruCache<V> {
  private map = new Map<string, V>();
  private weights = new Map<string, number>();
  private totalWeight = 0;
  private disposed = false;

  constructor(
    private capacity: number,
    private onEvict?: (value: V) => void,
    private getWeight: (value: V) => number = () => 1,
  ) {}

  get size(): number {
    return this.map.size;
  }

  get weight(): number {
    return this.totalWeight;
  }

  get(key: string): V | undefined {
    if (!this.map.has(key)) return undefined;
    const value = this.map.get(key)!;
    // Refresh recency.
    this.map.delete(key);
    this.map.set(key, value);
    return value;
  }

  has(key: string): boolean {
    return this.map.has(key);
  }

  /**
   * Replacing a key disposes the previous value (unless it is the same
   * object): silently dropping it leaked one native bitmap per collision.
   */
  set(key: string, value: V): void {
    if (this.map.has(key)) {
      const previous = this.map.get(key)!;
      const prevWeight = this.weights.get(key) ?? 0;
      this.map.delete(key);
      this.weights.delete(key);
      this.totalWeight -= prevWeight;
      if (previous !== value) this.onEvict?.(previous);
    }
    const weight = Math.max(1, this.getWeight(value));
    this.map.set(key, value);
    this.weights.set(key, weight);
    this.totalWeight += weight;

    // Keep at least the newly inserted entry alive (when capacity > 0) so
    // returning it to the caller never hands back an immediately closed bitmap.
    while (
      this.totalWeight > this.capacity &&
      (this.map.size > 1 || this.capacity <= 0)
    ) {
      const oldestKey = this.map.keys().next().value as string;
      const oldest = this.map.get(oldestKey)!;
      const oldestWeight = this.weights.get(oldestKey) ?? 0;
      this.map.delete(oldestKey);
      this.weights.delete(oldestKey);
      this.totalWeight -= oldestWeight;
      this.onEvict?.(oldest);
    }
  }

  delete(key: string): void {
    const value = this.map.get(key);
    if (value !== undefined) {
      const w = this.weights.get(key) ?? 0;
      this.map.delete(key);
      this.weights.delete(key);
      this.totalWeight -= w;
      this.onEvict?.(value);
    }
  }

  /** Evicts only entries whose key starts with `prefix` (e.g. one assetId). */
  deleteByPrefix(prefix: string): void {
    const keysToDelete: string[] = [];
    for (const key of this.map.keys()) {
      if (key.startsWith(prefix)) keysToDelete.push(key);
    }
    for (const key of keysToDelete) {
      this.delete(key);
    }
  }

  clear(): void {
    for (const value of this.map.values()) this.onEvict?.(value);
    this.map.clear();
    this.weights.clear();
    this.totalWeight = 0;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.clear();
  }
}
