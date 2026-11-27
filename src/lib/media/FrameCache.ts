/**
 * Generic LRU cache with explicit resource disposal — used for decoded
 * ImageBitmaps so native memory is released deterministically.
 */
export class LruCache<V> {
  private map = new Map<string, V>();
  private disposed = false;

  constructor(
    private capacity: number,
    private onEvict?: (value: V) => void,
  ) {}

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
      this.map.delete(key);
      if (previous !== value) this.onEvict?.(previous);
    }
    this.map.set(key, value);
    while (this.map.size > this.capacity) {
      const oldestKey = this.map.keys().next().value as string;
      const oldest = this.map.get(oldestKey)!;
      this.map.delete(oldestKey);
      this.onEvict?.(oldest);
    }
  }

  delete(key: string): void {
    const value = this.map.get(key);
    if (value !== undefined) {
      this.map.delete(key);
      this.onEvict?.(value);
    }
  }

  clear(): void {
    for (const value of this.map.values()) this.onEvict?.(value);
    this.map.clear();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.clear();
  }
}
