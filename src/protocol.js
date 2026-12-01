// What a renderer tile may ask its host for, and the host's rules for answering: the shared base of renderer-host
// (claude/renderer-host-module-plan.md, RH4). Moved out of Raku's src/renderers.js on Dec 1 2026, unchanged apart from
// the limits, which are passed in (Raku passes its own; the defaults here are the same numbers).
// No DOM: tested in Node (test/protocol.test.mjs).
//
// The talk is the tiles spec's data protocol (tp-data, https://dasl.ing/tp-data.html):
//   tile → host   tiles-protocol-up-data-ready                 (its listen(): ready for the record)
//   host → tile   tiles-protocol-down-data-payload  { uri, cid, did, handle, collection, rkey, value, host? }  (host: { name })
//   tile → host   tiles-protocol-up-data-payload    { picture: "<blob cid>", from: "at://…" }
//   host → tile   tiles-protocol-down-data-payload  { gotPicture, from, type, bytes }  or  { gotPicture, from, error }
//   tile → host   tiles-protocol-up-data-payload    { piece: "<blob cid>", from: "at://…" }                 (videos)
//   host → tile   tiles-protocol-down-data-payload  { gotPiece, from, bytes }  or  { gotPiece, from, error }
//                                                   then, for a one-second piece, its S2PA signature (s2pa.js):
//                                                   { pieceSigned, from, signed: { by, handle, key } | { error } }
//   tile → host   tiles-protocol-up-data-payload    { link: "https://…", from: "at://…" }                  (videos)
//                                                   (shown to the viewer first; opened only if the viewer says so)
// Clips (the video renderer, pyxorium/renderer-tiles) asks for exactly these three: piece, picture and link.

export const READY = 'tiles-protocol-up-data-ready';
export const UP = 'tiles-protocol-up-data-payload';
export const DOWN = 'tiles-protocol-down-data-payload';

/**
 * The limits a host keeps for a renderer (Raku's RENDER has these same numbers, and checks it in its tests):
 * openMaxChars: the longest at:// address taken; gapMs: requests from one renderer closer than this to the last are
 * ignored (links); getMax: records and pictures one renderer may have the host fetch per load; pictureMaxBytes: the
 * largest picture handed over; pieceMaxBytes: the largest media file (index.json up to 2 MB, a piece at most 1 MB);
 * pieceMs: kept for parity with Raku (a piece's time limit is the file store's); pieceLoadBytes: media bytes per load
 * (as a tile's 500 MB: a long video watched twice); linkMax: links a renderer may ask to open per load.
 */
export const HOST_LIMITS = Object.freeze({ openMaxChars: 600, gapMs: 1000, getMax: 20, pictureMaxBytes: 1024 * 1024,
  pieceMaxBytes: 2 * 1024 * 1024, pieceMs: 60 * 1000, pieceLoadBytes: 500 * 1024 * 1024, linkMax: 10 });

/**
 * What a host hands a renderer: the record as stored, and where it came from. The same shape for every kind. `host`
 * (optional, 0.2.0; claude/renderer-host-module-plan.md, RH13): the host's own name, sent as host: { name } (Clips says
 * "checked by <name>"); left out when not given, as Raku 0.1.0 sends it.
 */
export function recordPayload({ did, handle = null, collection, rkey, cid, value, host = null }) {
  const p = { uri: `at://${did}/${collection}/${rkey}`, cid: typeof cid === 'string' ? cid : null, did, handle: handle || null, collection, rkey, value };
  if (typeof host === 'string' && host) p.host = { name: host };
  return p;
}

/** How many records (and pictures) one renderer may have the host fetch: at most `max`, counted per load. */
export function createGetBudget({ max = HOST_LIMITS.getMax } = {}) {
  let used = 0;
  return { take() { if (used >= max) return false; used += 1; return true; } };
}

/** A small gate per renderer: one request at a time, none within `gapMs` of the last. */
export function createOpenGate({ gapMs = HOST_LIMITS.gapMs, now = () => Date.now() } = {}) {
  let last = -Infinity;
  return { take() { const t = now(); if (t - last < gapMs) return false; last = t; return true; } };
}

// ---------- pictures ----------

/** The pictures a host hands a renderer: no SVG (it can carry script), only these, checked from the bytes. */
export const PICTURE_TYPES = Object.freeze(['image/png', 'image/jpeg', 'image/webp', 'image/gif']);

/** A picture's kind from its first bytes: PNG, JPEG, WebP, GIF or SVG (moved from Raku's moderation.js). */
export function sniffPicture(bytes) {
  const b = bytes;
  if (b.length > 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'image/png';
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.length > 12 && b[0] === 0x52 && b[1] === 0x49 && b[8] === 0x57 && b[9] === 0x45) return 'image/webp';
  if (b.length > 6 && b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) return 'image/gif';
  const head = new TextDecoder().decode(b.slice(0, 512)).trimStart().toLowerCase();
  if (head.startsWith('<svg') || (head.startsWith('<?xml') && head.includes('<svg'))) return 'image/svg+xml';
  return null;
}

/** The picture a renderer asks for, { cid, from }, or null when the request isn't one (a blob cid, an at:// record). */
export function readPictureRequest(payload, limits = HOST_LIMITS) {
  if (!payload || typeof payload !== 'object') return null;
  const { picture: cid, from } = payload;
  if (typeof cid !== 'string' || !/^b[a-z2-7]{20,120}$/.test(cid)) return null;
  if (typeof from !== 'string' || from.length > limits.openMaxChars || !/^at:\/\/[^\s]+$/i.test(from)) return null;
  return { cid, from };
}

// Every blob a record lists ({ $type: "blob", ref: { $link } }, as records come from getRecord), a few levels deep, at
// most BLOBS_MAX. (Nov 28: it was 500, and a 4:37 video lists 562 blobs; the account's server hands a record's fields back
// shortest name first, so its muxl pieces came before its poster and filled the 500: the poster was refused. 50,000 is
// the video lexicon's most, 8 tracks of 10,000 pieces, still quick to walk.)
export const BLOBS_MAX = 50000;
function blobsIn(value, out = new Set(), depth = 0) {
  if (out.size >= BLOBS_MAX || depth > 8 || !value || typeof value !== 'object') return out;
  if (Array.isArray(value)) { for (const v of value) blobsIn(v, out, depth + 1); return out; }
  if (value.$type === 'blob' && value.ref && typeof value.ref.$link === 'string') out.add(value.ref.$link);
  for (const v of Object.values(value)) blobsIn(v, out, depth + 1);
  return out;
}

/**
 * May a renderer have the host fetch this picture? `seen` maps each record address the host has handed this renderer
 * in this load (the record it was given, and any others it was sent, by the address sent) to { did, value }.
 * → that record's { did } when `from` is one of them and it lists `cid` as a blob, else null.
 */
export function pictureSource(req, seen) {
  const rec = req && seen && typeof seen.get === 'function' ? seen.get(req.from) : null;
  return rec && blobsIn(rec.value).has(req.cid) ? { did: rec.did } : null;
}

// ---------- videos ----------

const BLOB_CID = /^b[a-z2-7]{20,120}$/;
const isAt = (s, limits) => typeof s === 'string' && s.length <= limits.openMaxChars && /^at:\/\/[^\s]+$/i.test(s);

/** The media file a renderer asks for, { cid, from }, or null when the request isn't one (a blob cid, an at:// record). */
export function readPieceRequest(payload, limits = HOST_LIMITS) {
  if (!payload || typeof payload !== 'object') return null;
  const { piece: cid, from } = payload;
  if (typeof cid !== 'string' || !BLOB_CID.test(cid) || !isAt(from, limits)) return null;
  return { cid, from };
}

/**
 * May a renderer have the host fetch this media file? Only a file the record it was handed lists in its `muxl` section
 * (index.json, the header, a track's init or one of its pieces), and only when `from` is that record's address as sent.
 * → { did, size, segment } (size: as the record declares it; segment: one of the one-second pieces), else null.
 */
export function pieceSource(req, given) {
  if (!req || !given || req.from !== given.uri) return null;
  const m = given.value && typeof given.value === 'object' ? given.value.muxl : null;
  if (!m || typeof m !== 'object') return null;
  const tracks = Array.isArray(m.tracks) ? m.tracks.filter((t) => t && typeof t === 'object') : [];
  const pieces = new Set(tracks.flatMap((t) => (Array.isArray(t.segments) ? t.segments : [])));
  const listed = [m.index, m.header, ...tracks.flatMap((t) => [t.init, ...(Array.isArray(t.segments) ? t.segments : [])])];
  for (const b of listed) {
    if (b && typeof b === 'object' && b.ref && b.ref.$link === req.cid) {
      const size = Number(b.size);
      // segment: one of the one-second pieces (the files a signed video signs; S2PA, claude/s2pa-video-plan.md)
      return { did: given.did, size: Number.isFinite(size) && size > 0 ? size : 0, segment: pieces.has(b) };
    }
  }
  return null;
}

/** A renderer's allowance of media bytes per load (as a tile's): take(n) → false once it's spent. */
export function createPieceBudget({ bytes = HOST_LIMITS.pieceLoadBytes } = {}) {
  const budget = { left: bytes };
  return { budget, take(n) { if (budget.left <= 0 || n > budget.left) return false; return true; } };
}

/** The link a renderer asks the host to show, { url, from }, or null when the request isn't one. */
export function readLinkRequest(payload, limits = HOST_LIMITS) {
  if (!payload || typeof payload !== 'object') return null;
  const { link: url, from } = payload;
  if (typeof url !== 'string' || url.length > 2000 || !isAt(from, limits)) return null;
  return { url, from };
}

/**
 * May a renderer have the host show this link? Only an https address the record it was handed lists in its own `links`
 * ({ label, url }), exactly as written there, and only when `from` is that record's address as sent. → { url, label }
 * (the label as the record gives it), else null.
 */
export function linkAllowed(req, given) {
  if (!req || !given || req.from !== given.uri) return null;
  const links = given.value && typeof given.value === 'object' && Array.isArray(given.value.links) ? given.value.links : [];
  for (const l of links.slice(0, 4)) {
    if (!l || typeof l !== 'object' || l.url !== req.url) continue;
    try {
      const u = new URL(l.url);
      if (u.protocol !== 'https:' || u.username || u.password) return null;
    } catch { return null; }
    return { url: l.url, label: typeof l.label === 'string' ? l.label.slice(0, 64) : '' };
  }
  return null;
}
