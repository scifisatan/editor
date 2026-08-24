import type { NextRequest } from "next/server";

/**
 * Minimal in-memory per-IP rate limiting (M3). Both AI routes are proxies to
 * a billed vendor — without this, anyone who finds the deployed URL can
 * spend the configured key's balance. For a single-region deployment this is
 * sufficient; swap for durable limiting (Upstash/edge middleware) when
 * scaling beyond one instance.
 */
const buckets = new Map<string, number[]>();

export function rateLimit(
  key: string,
  limit: number,
  windowMs: number,
): { ok: boolean; retryAfterSec: number } {
  const now = Date.now();
  const hits = (buckets.get(key) ?? []).filter((t) => now - t < windowMs);
  if (hits.length >= limit) {
    const retryAfterSec = Math.ceil((windowMs - (now - hits[0])) / 1000);
    return { ok: false, retryAfterSec };
  }
  hits.push(now);
  buckets.set(key, hits);
  if (buckets.size > 10_000) {
    // Bound memory: drop stale buckets.
    for (const [k, v] of buckets) {
      if (v.every((t) => now - t >= windowMs)) buckets.delete(k);
    }
  }
  return { ok: true, retryAfterSec: 0 };
}

export function clientKey(req: NextRequest): string {
  return (
    req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ??
    req.headers.get("x-real-ip") ??
    "local"
  );
}

/** Rejects oversized request bodies before parsing (M3). */
export function bodyTooLarge(req: NextRequest, maxBytes: number): boolean {
  const len = Number(req.headers.get("content-length") ?? 0);
  return len > maxBytes;
}
