// The pinned loader: loads a renderer's (or a table's) tile, but only the exact version a host approved, by its record's
// address and CID; it refuses a tile whose record isn't the pinned one, and checks every file against its content
// address before handing it over (claude/renderer-host-module-plan.md, RH4). Moved out of Raku's src/tables/pinned.js on
// Dec 1 2026, unchanged apart from the collection and limits, which are passed in (the defaults are Raku's numbers).
// Raku's own history of it: an adapted copy of the site's src/sevenup/pinned-loader.js (and Daisy's), for tables, then
// renderer tiles too. Every request goes through net.js's careful fetching and the host's account lookups (resolver).

import { fetchLimited, fetchJson } from './net.js';

export const TILE_COLLECTION = 'ing.dasl.masl';
// fileMs: one of a tile's files; lookupMs: a record; recordBytes: a tile's record (as Raku's LIMITS).
export const PINNED_LIMITS = Object.freeze({ fileMs: 60000, lookupMs: 10000, recordBytes: 2 * 1024 * 1024 });

const NOT_FOUND = { ok: false, status: 404, statusText: 'Not found' };
const MASL_HEADERS = ['content-disposition', 'content-encoding', 'content-language', 'content-security-policy', 'content-type',
  'link', 'permissions-policy', 'referrer-policy', 'service-worker-allowed', 'sourcemap', 'speculation-rules',
  'supports-loading-mode', 'x-content-type-options'];

function maslResponse(entry, body) {
  const headers = {};
  for (const k of MASL_HEADERS) if (typeof entry[k] !== 'undefined') headers[k] = entry[k];
  return { ok: true, status: 200, statusText: 'Ok', headers, body };
}

// A file's raw-codec CIDv1 ("bafkrei…"), as a PDS gives a blob.
export async function rawCid(bytes) {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  const all = new Uint8Array(4 + digest.length);
  all.set([0x01, 0x55, 0x12, 0x20], 0);
  all.set(digest, 4);
  const A = 'abcdefghijklmnopqrstuvwxyz234567';
  let out = 'b', buffer = 0, bits = 0;
  for (const byte of all) {
    buffer = (buffer << 8) | byte; bits += 8;
    while (bits >= 5) { out += A[(buffer >>> (bits - 5)) & 31]; bits -= 5; }
  }
  if (bits > 0) out += A[(buffer << (5 - bits)) & 31];
  return out;
}

export class TileChanged extends Error {}

// Tile: @dasl/tile-loader's Tile class, passed in (so this file runs in Node for the tests, and each host keeps its own
// loader: RH6). pins: [{ uri, cid }]; resolver: { account(did) → { pds } }.
export function createPinnedLoader({ Tile, pins, resolver, fetchImpl = globalThis.fetch, onRefused = () => {}, collection = TILE_COLLECTION, limits = PINNED_LIMITS }) {
  const COLLECTION = collection, LIMITS = limits;
  const files = new Map();                     // cid → Promise<ArrayBuffer | null>, kept while the page is open
  async function blob(pds, did, cid) {
    if (!files.has(cid)) {
      files.set(cid, (async () => {
        const r = await fetchLimited(`${pds}/xrpc/com.atproto.sync.getBlob?did=${encodeURIComponent(did)}&cid=${encodeURIComponent(cid)}`,
          { timeoutMs: LIMITS.fileMs, maxBytes: 20 * 1024 * 1024, fetchImpl });
        if (!r.ok) return null;
        return (await rawCid(r.bytes)) === cid ? r.bytes.buffer : null;      // not the pinned bytes: refuse
      })().catch(() => null));
    }
    const buf = await files.get(cid);
    if (!buf) { files.delete(cid); return null; }
    return buf.slice(0);                       // a fresh copy each time (the loader may hand it on)
  }

  return {
    async load(url, mothership) {
      const pin = pins.find((p) => p.uri === url);
      if (!pin) return false;                  // only the pinned tiles
      const [did, collection, rkey] = url.replace(/^at:\/\//, '').split('/');
      if (collection !== COLLECTION) return false;
      const { pds } = await resolver.account(did);
      const r = await fetchJson(`${pds}/xrpc/com.atproto.repo.getRecord?repo=${encodeURIComponent(did)}&collection=${COLLECTION}&rkey=${encodeURIComponent(rkey)}`,
        { timeoutMs: LIMITS.lookupMs, maxBytes: LIMITS.recordBytes, fetchImpl });
      if (!r.ok) return false;
      const body = r.json;
      if (!body || body.cid !== pin.cid || !body.value || !body.value.tile) {
        onRefused(url, body && body.cid);
        throw new TileChanged(`${url} has changed since it was pinned (record ${body && body.cid}, expected ${pin.cid}).`);
      }
      const manifest = body.value.tile;
      return new Tile(mothership, url, manifest, {
        async resolvePath(path) {
          const entry = manifest.resources && manifest.resources[path];
          const src = entry && entry.src;
          const cid = src && (src.$link || (src.ref && src.ref.$link));
          if (!cid) return NOT_FOUND;
          const data = await blob(pds, did, cid);
          return data ? maslResponse(entry, data) : NOT_FOUND;
        },
      });
    },
  };
}
