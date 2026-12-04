// Another source for a video's pieces, besides the record's own PDS (claude/muxl-mixed-sources-notes.md, Round A, MX8 to
// MX10; renderer-host 0.3.0). Off unless a host passes `other` to createAnswers: then each piece the record lists is asked
// of that server first (at `${base}/pieces/${cid}`), and the PDS is asked as well when the server
//   - says it hasn't got the piece, or fails (at once);
//   - hasn't started answering within raceMs (1.5 s): both are then in the race;
//   - sends bytes that aren't the piece the record names (rejected by the CID check).
// Whichever copy arrives first and passes its CID check is the one handed on; the other is dropped. Trust stays with the
// record: every piece is checked against its CID, wherever it came from.
//
// The console log (MX9): one line per piece (second, track, where it came from, time taken, the check; when the PDS was
// asked and why), then a summary once every one-second piece of the video has been answered (counts per source, average
// and slowest per source, rejections), also kept as text for copying (log.summary()).
//
// No DOM: tested in Node (test/other-source.test.mjs).

import { checkUrl, NetError } from './net.js';
import { rawCid } from './pinned.js';

export const OTHER_LIMITS = Object.freeze({ raceMs: 1500, fileMs: 30000 });

/** Checks a host's `other` option: { base, … } with base an https address of a public host. Returns the clean base. */
export function otherBase(base) {
  const u = checkUrl(String(base || ''));
  return u.origin + u.pathname.replace(/\/+$/, '');
}

/**
 * One piece, from the other source with the PDS as fallback.
 *   cid       the piece's CID, as the record names it
 *   other     { base, fetchImpl, raceMs, fileMs }
 *   fromPds   () → Promise<ArrayBuffer | null>: the host's usual fetch (its file store)
 *   maxBytes  the most bytes the other source may send
 *   now       a clock in ms (performance.now)
 * → { buf: ArrayBuffer | null, source: 'app' | 'PDS' | null, ms, rejected, pdsAt, pdsWhy, error }
 *   pdsAt: when the PDS was asked (ms after the start; null when it wasn't); pdsWhy: 'missing', 'error', 'slow', 'rejected'.
 */
export async function mixedPiece({ cid, other, fromPds, maxBytes, now = () => performance.now() }) {
  const t0 = now();
  const raceMs = other.raceMs ?? OTHER_LIMITS.raceMs;
  const fetchImpl = other.fetchImpl || globalThis.fetch;
  const controller = new AbortController();
  const out = { buf: null, source: null, ms: 0, rejected: false, pdsAt: null, pdsWhy: null, error: null };

  return new Promise((resolve) => {
    let done = false, otherDone = false, pdsDone = true, pdsError = null, otherError = null, started = false;
    const finish = (buf, source) => {
      if (done) return;
      done = true;
      clearTimeout(slow); clearTimeout(limit);
      if (source !== 'app') controller.abort();
      Object.assign(out, { buf, source, ms: Math.round(now() - t0) });
      // Neither copy will do: the PDS's answer decides the error, as without the other source.
      if (!buf) out.error = pdsError === 'too-big' || pdsError === 'changed' ? pdsError : 'not-found';
      resolve(out);
    };
    const settle = () => { if (!done && otherDone && pdsDone) finish(null, null); };
    const askPds = (why) => {
      if (out.pdsAt !== null || done) return;
      out.pdsAt = Math.round(now() - t0);
      out.pdsWhy = why;
      pdsDone = false;
      Promise.resolve().then(fromPds).then(async (buf) => {
        if (done) return;
        if (!buf) { pdsError = 'not-found'; return; }
        if ((await rawCid(new Uint8Array(buf))) !== cid) { pdsError = 'changed'; return; }
        finish(buf, 'PDS');
      }, (err) => { pdsError = err instanceof NetError && err.code === 'too-large' ? 'too-big' : 'not-found'; })
        .finally(() => { pdsDone = true; settle(); });
    };
    const slow = setTimeout(() => { if (!started) askPds('slow'); }, raceMs);
    const limit = setTimeout(() => controller.abort(), other.fileMs ?? OTHER_LIMITS.fileMs);

    (async () => {
      let res;
      try {
        res = await fetchImpl(`${other.base}/pieces/${cid}`, { signal: controller.signal, credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store' });
      } catch { otherError = 'network'; askPds('error'); return; }
      started = true;
      if (!res.ok) { otherError = res.status === 404 ? 'missing' : 'error'; askPds(otherError); return; }
      const declared = Number(res.headers?.get?.('content-length'));
      if (declared && declared > maxBytes) { otherError = 'too-big'; controller.abort(); askPds('error'); return; }
      let bytes;
      try { bytes = new Uint8Array(await res.arrayBuffer()); } catch { otherError = 'network'; askPds('error'); return; }
      if (done) return;
      if (bytes.byteLength > maxBytes) { otherError = 'too-big'; askPds('error'); return; }
      if ((await rawCid(bytes)) !== cid) { out.rejected = true; otherError = 'changed'; askPds('rejected'); return; }
      finish(bytes.buffer.byteLength === bytes.byteLength ? bytes.buffer : bytes.slice().buffer, 'app');
    })().finally(() => { otherDone = true; settle(); });
  });
}

/** Which file of the record a CID is: { second, track } for a one-second piece, or { name } for the index, header, an init. */
export function describePiece(value, cid) {
  const m = value?.muxl;
  if (!m || typeof m !== 'object') return { name: 'file' };
  const is = (b) => b && typeof b === 'object' && b.ref && b.ref.$link === cid;
  if (is(m.index)) return { name: 'index' };
  if (is(m.header)) return { name: 'header' };
  const tracks = Array.isArray(m.tracks) ? m.tracks : [];
  for (const t of tracks) {
    if (!t || typeof t !== 'object') continue;
    const track = trackName(t.kind);
    if (is(t.init)) return { name: `${track} init`, track };
    const i = Array.isArray(t.segments) ? t.segments.findIndex(is) : -1;
    if (i >= 0) return { second: i, track };
  }
  return { name: 'file' };
}

const trackName = (kind) => (kind === 'video' ? 'picture' : kind === 'audio' ? 'sound' : String(kind || 'track'));

/** How many one-second pieces the record lists (every track). */
export function countSeconds(value) {
  const tracks = Array.isArray(value?.muxl?.tracks) ? value.muxl.tracks : [];
  return tracks.reduce((n, t) => n + (Array.isArray(t?.segments) ? t.segments.length : 0), 0);
}

/**
 * The per-piece log (MX9) for one load of one video. `out` is the console (or a stand-in with log()); `label` names the
 * video (its title). summary() is the summary text at any time; it's also written to `out` once, when every one-second
 * piece has been answered.
 */
export function createPieceLog({ value, label = 'video', base = '', out = globalThis.console, onSummary = () => {} } = {}) {
  const total = countSeconds(value);
  const answered = new Set();
  const rows = [];
  let shown = false;
  const say = (line) => { try { out.log(line); } catch { /* the console's trouble isn't playback's */ } };
  say(`[pieces] "${label}": asking ${base || 'the other source'} first, the PDS as fallback (${total} one-second pieces).`);

  function add(cid, r) {
    const what = describePiece(value, cid);
    const row = { cid, ...what, source: r.source || 'none', ms: r.ms, check: r.buf ? 'passed' : (r.error || 'failed'), rejected: r.rejected, pdsAt: r.pdsAt, pdsWhy: r.pdsWhy };
    rows.push(row);
    say(line(row));
    if (what.second !== undefined) answered.add(`${what.track} ${what.second}`);
    if (!shown && total && answered.size >= total) {
      shown = true;
      const text = summary();
      say(text);
      try { onSummary(text); } catch { /* ignore */ }
    }
    return row;
  }

  function summary() {
    const by = new Map();
    for (const r of rows) {
      const s = by.get(r.source) || { n: 0, sum: 0, max: 0, maxAt: '' };
      s.n += 1; s.sum += r.ms;
      if (r.ms >= s.max) { s.max = r.ms; s.maxAt = place(r); }
      by.set(r.source, s);
    }
    const out = [`[pieces] Summary for "${label}" (${rows.length} files answered; ${answered.size} of ${total} one-second pieces):`];
    for (const [source, s] of by) out.push(`  ${source.padEnd(4)} ${String(s.n).padStart(4)} files, average ${Math.round(s.sum / s.n)} ms, slowest ${s.max} ms (${s.maxAt})`);
    const rejected = rows.filter((r) => r.rejected);
    out.push(`  rejected from the app (CID check): ${rejected.length}${rejected.length ? ` (${rejected.map(place).join(', ')})` : ''}`);
    const slow = rows.filter((r) => r.pdsWhy === 'slow');
    out.push(`  app slow, PDS asked too: ${slow.length}${slow.length ? ` (${slow.map((r) => `${place(r)}, PDS asked at ${r.pdsAt} ms, ${r.source} won`).join('; ')})` : ''}`);
    const missing = rows.filter((r) => r.pdsWhy === 'missing');
    out.push(`  missing on the app: ${missing.length}${missing.length ? ` (${span(missing)})` : ''}`);
    const failed = rows.filter((r) => !r.source || r.source === 'none');
    out.push(`  not answered: ${failed.length}${failed.length ? ` (${failed.map(place).join(', ')})` : ''}`);
    return out.join('\n');
  }

  return { add, summary, rows, get total() { return total; } };
}

const place = (r) => (r.second !== undefined ? `${r.second}s ${r.track}` : r.name);

function line(r) {
  const why = r.pdsWhy === 'slow' ? `app slow: PDS asked at ${r.pdsAt} ms`
    : r.pdsWhy === 'rejected' ? `the app's copy rejected (wrong CID): PDS asked at ${r.pdsAt} ms`
      : r.pdsWhy === 'missing' ? `missing on the app: PDS asked at ${r.pdsAt} ms`
        : r.pdsWhy === 'error' ? `the app failed: PDS asked at ${r.pdsAt} ms` : '';
  return `[pieces] ${place(r).padEnd(14)} ${String(r.source).padEnd(4)} ${String(r.ms).padStart(5)} ms  ${r.check}${why ? `  (${why})` : ''}`;
}

// "20s to 29s picture, 20s to 29s sound" for the missing rows
function span(rows) {
  const by = new Map();
  for (const r of rows) {
    const k = r.track || r.name;
    if (!by.has(k)) by.set(k, []);
    if (r.second !== undefined) by.get(k).push(r.second);
  }
  return [...by].map(([k, s]) => (s.length ? `${Math.min(...s)}s to ${Math.max(...s)}s ${k}` : k)).join(', ');
}
