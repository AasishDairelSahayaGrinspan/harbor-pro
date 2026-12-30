import { useEffect, useState } from "react";
import { harborApi, isTauriRuntime } from "@/lib/tauri";

const MAX_CACHE = 400;
const MAX_CONCURRENT = 4;

const thumbCache = new Map<string, string | null>();
const inflight = new Map<string, Promise<string | null>>();

let activeCount = 0;
const waitQueue: Array<() => void> = [];

function schedule<T>(fn: () => Promise<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const run = () => {
      activeCount += 1;
      fn()
        .then(resolve, reject)
        .finally(() => {
          activeCount -= 1;
          const next = waitQueue.shift();
          if (next) next();
        });
    };
    if (activeCount < MAX_CONCURRENT) run();
    else waitQueue.push(run);
  });
}

function setCached(key: string, value: string | null) {
  if (thumbCache.has(key)) {
    thumbCache.delete(key);
  } else if (thumbCache.size >= MAX_CACHE) {
    const firstKey = thumbCache.keys().next().value;
    if (firstKey !== undefined) thumbCache.delete(firstKey);
  }
  thumbCache.set(key, value);
}

export function useFileThumbnail(
  path: string | null | undefined,
  maxSize: number,
  enabled = true,
  mtimeMs?: number,
): string | null {
  const bucket = maxSize <= 64 ? 64 : maxSize <= 128 ? 128 : maxSize <= 256 ? 256 : 512;
  const cacheKey = path ? `${path}::${bucket}::${mtimeMs ?? 0}` : null;

  const [url, setUrl] = useState<string | null>(() => {
    if (!enabled || !cacheKey) return null;
    return thumbCache.get(cacheKey) ?? null;
  });

  useEffect(() => {
    if (!enabled || !path || !cacheKey || !isTauriRuntime()) {
      setUrl(null);
      return;
    }
    if (thumbCache.has(cacheKey)) {
      const hit = thumbCache.get(cacheKey) ?? null;
      thumbCache.delete(cacheKey);
      thumbCache.set(cacheKey, hit);
      setUrl(hit);
      return;
    }

    setUrl(null);
    let cancelled = false;
    let promise = inflight.get(cacheKey);
    if (!promise) {
      promise = schedule(() =>
        harborApi
          .getFileThumbnail(path, bucket)
          .catch(() => null)
          .then((res) => {
            setCached(cacheKey, res);
            inflight.delete(cacheKey);
            return res;
          }),
      );
      inflight.set(cacheKey, promise);
    }

    void promise.then((res) => {
      if (!cancelled) setUrl(res);
    });

    return () => {
      cancelled = true;
    };
  }, [bucket, cacheKey, enabled, path]);

  return url;
}
