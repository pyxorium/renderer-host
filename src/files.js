// Files kept while the page is open, shared by every video on it (so a second watched again comes from memory), for a
// page hosting Clips that isn't Raku. A copy of Raku's createFileStore (src/tiles.js, itself from the site's
// at-tile-loader.js), Dec 1 2026; Raku keeps its own, which also serves ordinary tiles.

import { fetchLimited } from './net.js';

export const FILE_LIMITS = Object.freeze({ fileMs: 60000, keepBytes: 150 * 1024 * 1024 });

export function createFileStore({ fetchImpl = globalThis.fetch, limits = FILE_LIMITS } = {}) {
  const kept = new Map();      // `${did} ${cid}` -> Uint8Array, least recently used first
  const pending = new Map();
  let keptBytes = 0;

  function keep(key, bytes) {
    if (kept.has(key)) return;
    kept.set(key, bytes);
    keptBytes += bytes.byteLength;
    for (const [k, b] of kept) {
      if (keptBytes <= limits.keepBytes || k === key) break;
      kept.delete(k);
      keptBytes -= b.byteLength;
    }
  }

  /** The bytes of one file; `budget` is the caller's remaining allowance (an object with .left, spent here). */
  async function get(pds, did, cid, budget) {
    const key = `${did} ${cid}`;
    let bytes = kept.get(key);
    if (bytes) {
      kept.delete(key);
      kept.set(key, bytes);
    } else {
      let p = pending.get(key);
      if (!p) {
        const url = `${pds}/xrpc/com.atproto.sync.getBlob?did=${encodeURIComponent(did)}&cid=${encodeURIComponent(cid)}`;
        p = fetchLimited(url, { timeoutMs: limits.fileMs, maxBytes: Math.max(0, budget.left), fetchImpl })
          .then((r) => (r.ok ? r.bytes : null))
          .finally(() => pending.delete(key));
        pending.set(key, p);
      }
      bytes = await p;
      if (!bytes) return null;
      keep(key, bytes);
    }
    budget.left -= bytes.byteLength;
    return bytes.slice().buffer;   // a fresh copy each time (the frame may be handed the buffer)
  }

  return { get, forget() { kept.clear(); pending.clear(); keptBytes = 0; }, get keptBytes() { return keptBytes; } };
}
