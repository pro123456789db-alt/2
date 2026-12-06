import type { SummarizeSuccessResponse, SummaryDepth } from './types';

const MAX_CACHE_ENTRIES = 5;

/**
 * Bounded in-memory LRU cache kept strictly in browser RAM (never written to
 * localStorage/sessionStorage or shared caches) to prevent duplicate API calls
 * when re-summarizing the identical file and depth in the same session.
 */
export class SessionSummaryCache {
  private readonly entries = new Map<string, SummarizeSuccessResponse>();

  static buildKey(
    contentHash: string,
    depth: SummaryDepth,
    focusNote: string
  ): string {
    return `${contentHash}::${depth}::${focusNote.trim().toLowerCase()}`;
  }

  get(key: string): SummarizeSuccessResponse | undefined {
    const found = this.entries.get(key);
    if (!found) return undefined;
    // Refresh LRU order
    this.entries.delete(key);
    this.entries.set(key, found);
    return found;
  }

  set(key: string, value: SummarizeSuccessResponse): void {
    if (this.entries.has(key)) {
      this.entries.delete(key);
    }
    this.entries.set(key, value);
    if (this.entries.size > MAX_CACHE_ENTRIES) {
      const oldestKey = this.entries.keys().next().value;
      if (oldestKey !== undefined) {
        this.entries.delete(oldestKey);
      }
    }
  }

  clear(): void {
    this.entries.clear();
  }

  get size(): number {
    return this.entries.size;
  }
}

export async function computeContentHash(bytes: Uint8Array): Promise<string> {
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const bufferSlice =
      bytes.byteOffset === 0 &&
      bytes.byteLength === bytes.buffer.byteLength &&
      bytes.buffer instanceof ArrayBuffer
        ? bytes.buffer
        : bytes.slice().buffer;
    const digest = await crypto.subtle.digest('SHA-256', bufferSlice);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  // Fallback deterministic FNV-1a 64-bit style digest if SubtleCrypto is unavailable
  let h1 = 0x811c9dc5;
  let h2 = 0x811c9dc5;
  for (let i = 0; i < bytes.length; i++) {
    h1 ^= bytes[i];
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= bytes[bytes.length - 1 - i];
    h2 = Math.imul(h2, 0x01000193);
  }
  return `${(h1 >>> 0).toString(16)}${(h2 >>> 0).toString(16)}_${bytes.length}`;
}
