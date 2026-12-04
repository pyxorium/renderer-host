// The other source for a video's pieces (other-source.js, answers.js's `other`; renderer-host 0.3.0, Round A of mixed
// sources, claude/muxl-mixed-sources-notes.md MX7 to MX10): served from the app, missing there, broken there, slow there,
// off by default, the console log and its summary. The fixture: one real signed second of "Doodle-Oop" (its sound).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createAnswers } from '../src/answers.js';
import { mixedPiece, describePiece, countSeconds, otherBase, createPieceLog } from '../src/other-source.js';
import { rawCid } from '../src/pinned.js';

const fixture = (f) => fileURLToPath(new URL(`./fixtures/s2pa/${f}`, import.meta.url));
const SIGNED = new Uint8Array(readFileSync(fixture('doodle-oop-sound-0001.bin')));
const AUDIT = JSON.parse(readFileSync(fixture('thunderbirdwine-audit.json'), 'utf8'));
const SIGNER = 'did:plc:joer5rzmwgec3dkr4srfmq45';
const P = 'did:plc:rqbqpaaluty5v47jwciowpik';
const URI = `at://${P}/cafe.thunderbird.video.track/3n3l4rodhakw5`;
const APP = 'https://muxl-pieces-lab.fly.dev';
const PIC = new TextEncoder().encode('a picture second, unsigned');
const INIT = new TextEncoder().encode('an init segment');
const blob = (cid, size) => ({ $type: 'blob', ref: { $link: cid }, mimeType: 'application/octet-stream', size });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const broken = (b) => { const c = b.slice(); c[Math.floor(c.length / 2)] ^= 0xff; return c; };

// app: { [cid]: bytes | { status } | { delay, bytes } }; pds: { [cid]: bytes } (default: the real bytes)
async function setup({ app = {}, pds = {}, other = {}, withOther = true } = {}) {
  const cids = { signed: await rawCid(SIGNED), pic: await rawCid(PIC), init: await rawCid(INIT) };
  const real = { [cids.signed]: SIGNED, [cids.pic]: PIC, [cids.init]: INIT };
  const value = { title: 'Doodle-Oop', createdAt: '2026-11-30T15:00:00.000Z',
    muxl: { index: blob(cids.init, INIT.length), tracks: [
      { kind: 'video', init: blob(cids.init, INIT.length), segments: [blob(cids.pic, PIC.length)] },
      { kind: 'audio', init: blob(cids.init, INIT.length), segments: [blob(cids.signed, SIGNED.length)] }] } };
  const posted = [], pdsAsked = [], appAsked = [], lines = [], summaries = [];
  const files = { async get(host, did, cid, budget) {
    pdsAsked.push(cid);
    await sleep(5);
    const b = cid in pds ? pds[cid] : real[cid];
    if (!b) return null;
    budget.left -= b.byteLength;
    return b.slice().buffer;
  } };
  const fetchImpl = async (url, { signal }) => {
    appAsked.push(url);
    const cid = url.split('/').pop();
    const a = cid in app ? app[cid] : real[cid];
    const delay = a && a.delay ? a.delay : 2;
    await new Promise((resolve, reject) => {
      const t = setTimeout(resolve, delay);
      signal.addEventListener('abort', () => { clearTimeout(t); reject(new Error('aborted')); });
    });
    if (!a) return new Response('not here', { status: 404 });
    if (a.status) return new Response('trouble', { status: a.status });
    return new Response(a.bytes || a, { status: 200, headers: { 'content-type': 'application/octet-stream' } });
  };
  const resolver = { account: async () => ({ pds: 'https://pds.fakepds.net' }), plcAudit: async () => AUDIT,
    checkedHandle: async (did) => (did === SIGNER ? 'thunderbirdwine.bsky.social' : null) };
  const answers = createAnswers({ given: { uri: URI, did: P, value }, files, resolver,
    post: (payload, transfer) => posted.push({ payload, transfer }),
    ...(withOther ? { other: { base: APP, fetchImpl, raceMs: 60, log: { log: (l) => lines.push(l) }, onSummary: (t) => summaries.push(t), ...other } } : {}) });
  return { answers, cids, posted, pdsAsked, appAsked, lines, summaries, value };
}

test('served: a piece the app holds comes from the app (CID checked), the PDS never asked; the signature still follows', async () => {
  const s = await setup();
  await s.answers.piece({ cid: s.cids.signed, from: URI });
  assert.deepEqual(s.appAsked, [`${APP}/pieces/${s.cids.signed}`]);
  assert.deepEqual(s.pdsAsked, [], 'the PDS untouched');
  const [got, signed] = s.posted;
  assert.deepEqual(new Uint8Array(got.payload.bytes), SIGNED);
  assert.deepEqual(got.transfer, [got.payload.bytes]);
  assert.deepEqual(signed.payload.signed, { by: SIGNER, handle: 'thunderbirdwine.bsky.social', key: 's2pa' });
  const row = s.answers.pieceLog().rows[0];
  assert.equal(row.source, 'app');
  assert.equal(row.second, 0);
  assert.equal(row.track, 'sound');
  assert.match(s.lines.at(-1), /^\[pieces\] 0s sound\s+app\s+\d+ ms  passed$/);
});

test('missing: the app says 404, so the PDS is asked at once and its copy handed on', async () => {
  const x = await setup({ app: { [await rawCid(PIC)]: undefined } });
  await x.answers.piece({ cid: x.cids.pic, from: URI });
  assert.deepEqual(x.pdsAsked, [x.cids.pic]);
  assert.deepEqual(new Uint8Array(x.posted[0].payload.bytes), PIC);
  const row = x.answers.pieceLog().rows[0];
  assert.equal(row.source, 'PDS');
  assert.equal(row.pdsWhy, 'missing');
  assert.ok(row.pdsAt < 60, 'asked at once, not after the wait');
  assert.match(x.lines.at(-1), /0s picture\s+PDS .* passed  \(missing on the app: PDS asked at \d+ ms\)/);
});

test('broken: the app\'s copy fails its CID check, is rejected, and the PDS\'s copy is handed on', async () => {
  const pic = await rawCid(PIC);
  const s = await setup({ app: { [pic]: broken(PIC) } });
  await s.answers.piece({ cid: pic, from: URI });
  assert.deepEqual(new Uint8Array(s.posted[0].payload.bytes), PIC, 'the real bytes, never the broken ones');
  const row = s.answers.pieceLog().rows[0];
  assert.equal(row.source, 'PDS');
  assert.equal(row.rejected, true);
  assert.equal(row.pdsWhy, 'rejected');
  assert.match(s.lines.at(-1), /the app's copy rejected \(wrong CID\)/);
});

test('slow: no answer started within the wait, so the PDS is asked too and the first good copy wins', async () => {
  const s = await setup({ app: { [await rawCid(SIGNED)]: { delay: 400, bytes: SIGNED } } });
  const t0 = performance.now();
  await s.answers.piece({ cid: s.cids.signed, from: URI });
  const took = performance.now() - t0;
  assert.ok(took < 300, `handed on from the PDS without waiting for the app (${Math.round(took)} ms)`);
  const row = s.answers.pieceLog().rows[0];
  assert.equal(row.source, 'PDS');
  assert.equal(row.pdsWhy, 'slow');
  assert.ok(row.pdsAt >= 55 && row.pdsAt < 200, `PDS asked at about the wait (${row.pdsAt} ms)`);
  assert.equal(s.posted.filter((p) => p.payload.gotPiece).length, 1, 'one copy handed on; the other dropped');
  assert.match(s.lines.at(-1), /app slow: PDS asked at \d+ ms/);
});

test('slow app, quick PDS: if the app\'s copy still wins the race, it is used (whichever passes first)', async () => {
  const cid = await rawCid(PIC);
  const r = await mixedPiece({ cid, maxBytes: 1e6, other: { base: APP, raceMs: 20,
    fetchImpl: async () => { await sleep(40); return new Response(PIC); } },
  fromPds: async () => { await sleep(200); return PIC.slice().buffer; } });
  assert.equal(r.source, 'app');
  assert.equal(r.pdsWhy, 'slow');
  assert.deepEqual(new Uint8Array(r.buf), PIC);
});

test('an app that fails (500) or can\'t be reached: the PDS at once', async () => {
  const cid = await rawCid(PIC);
  for (const fetchImpl of [async () => new Response('x', { status: 500 }), async () => { throw new TypeError('Failed to fetch'); }]) {
    const r = await mixedPiece({ cid, maxBytes: 1e6, other: { base: APP, raceMs: 1000, fetchImpl }, fromPds: async () => PIC.slice().buffer });
    assert.equal(r.source, 'PDS');
    assert.equal(r.pdsWhy, 'error');
    assert.ok(r.ms < 500);
  }
});

test('neither copy is the piece: refused as changed, nothing handed on', async () => {
  const pic = await rawCid(PIC);
  const s = await setup({ app: { [pic]: broken(PIC) }, pds: { [pic]: broken(PIC) } });
  await s.answers.piece({ cid: pic, from: URI });
  assert.deepEqual(s.posted.map((p) => p.payload), [{ gotPiece: pic, from: URI, error: 'changed' }]);
  const s2 = await setup({ app: { [pic]: undefined }, pds: { [pic]: null } });
  await s2.answers.piece({ cid: pic, from: URI });
  assert.equal(s2.posted[0].payload.error, 'not-found');
});

test('too big from the app: not read, the PDS asked instead', async () => {
  const cid = await rawCid(PIC);
  const r = await mixedPiece({ cid, maxBytes: 5, other: { base: APP, fetchImpl: async () => new Response(PIC, { headers: { 'content-length': String(PIC.length) } }) },
    fromPds: async () => PIC.slice().buffer });
  assert.equal(r.source, 'PDS');
  assert.equal(r.pdsWhy, 'error');
});

test('off by default: without `other`, nothing is asked of any other server and no log is kept', async () => {
  const s = await setup({ withOther: false });
  const before = globalThis.fetch;
  let called = 0;
  globalThis.fetch = async () => { called += 1; throw new Error('no'); };
  try { await s.answers.piece({ cid: s.cids.signed, from: URI }); } finally { globalThis.fetch = before; }
  assert.equal(called, 0);
  assert.deepEqual(s.appAsked, []);
  assert.deepEqual(s.pdsAsked, [s.cids.signed]);
  assert.equal(s.answers.pieceLog(), null);
  assert.deepEqual(s.lines, []);
});

test('a bad address for the other source (not https, private) turns it off, with a word in the console', async () => {
  for (const base of ['http://muxl-pieces-lab.fly.dev', 'https://localhost:8080', 'not an address']) {
    const s = await setup({ other: { base } });
    await s.answers.piece({ cid: s.cids.signed, from: URI });
    assert.deepEqual(s.appAsked, [], base);
    assert.deepEqual(s.pdsAsked, [s.cids.signed], base);
    assert.match(s.lines[0], /other source not used/, base);
  }
  assert.equal(otherBase('https://muxl-pieces-lab.fly.dev/'), APP);
});

test('a renderer that asks for no pieces logs nothing (the log starts at the first piece)', async () => {
  const s = await setup();
  assert.deepEqual(s.lines, []);
  await s.answers.picture({ cid: 'bafkreinothing', from: URI });
  assert.equal(s.answers.pieceLog(), null, 'asking for the log makes none');
  assert.deepEqual(s.lines, []);
});

test('the log: a line per piece, then the summary once every one-second piece has been answered', async () => {
  const pic = await rawCid(PIC);
  const s = await setup({ app: { [pic]: broken(PIC) } });
  await s.answers.piece({ cid: s.cids.init, from: URI });
  assert.equal(s.summaries.length, 0);
  await s.answers.piece({ cid: pic, from: URI });
  assert.equal(s.summaries.length, 0, 'not until both tracks\' seconds are in');
  await s.answers.piece({ cid: s.cids.signed, from: URI });
  assert.equal(s.summaries.length, 1);
  await s.answers.piece({ cid: s.cids.signed, from: URI });
  assert.equal(s.summaries.length, 1, 'once');
  const text = s.summaries[0];
  assert.match(s.lines[0], /^\[pieces\] "Doodle-Oop": asking https:\/\/muxl-pieces-lab\.fly\.dev first, the PDS as fallback \(2 one-second pieces\)\.$/);
  assert.match(s.lines[1], /^\[pieces\] index\s+app/, 'the index (the first file the record lists with that CID)');
  assert.match(text, /Summary for "Doodle-Oop" \(3 files answered; 2 of 2 one-second pieces\)/);
  assert.match(text, /  app\s+2 files, average \d+ ms, slowest \d+ ms/);
  assert.match(text, /  PDS\s+1 files/);
  assert.match(text, /rejected from the app \(CID check\): 1 \(0s picture\)/);
  assert.match(text, /app slow, PDS asked too: 0/);
  assert.equal(s.answers.pieceLog().summary().split('\n')[0], `[pieces] Summary for "Doodle-Oop" (4 files answered; 2 of 2 one-second pieces):`);
  assert.ok(s.lines.includes(text), 'the summary went to the console too');
});

test('which file a CID is, and how many seconds a record lists', async () => {
  const s = await setup();
  assert.deepEqual(describePiece(s.value, s.cids.pic), { second: 0, track: 'picture' });
  assert.deepEqual(describePiece(s.value, s.cids.signed), { second: 0, track: 'sound' });
  assert.deepEqual(describePiece(s.value, 'bafkreiunknown'), { name: 'file' });
  assert.equal(countSeconds(s.value), 2);
  assert.equal(countSeconds({}), 0);
  const log = createPieceLog({ value: s.value, out: { log() { throw new Error('a broken console'); } } });
  assert.doesNotThrow(() => log.add(s.cids.pic, { buf: new ArrayBuffer(1), source: 'app', ms: 3 }));
});

test('the missing span reads as a range in the summary (seconds 20 to 29, both tracks)', () => {
  const seg = (i, k) => blob(`bafkrei${k}${String(i).padStart(4, 'a')}`, 10);
  const value = { muxl: { tracks: ['video', 'audio'].map((k) => ({ kind: k, segments: Array.from({ length: 60 }, (_, i) => seg(i, k[0])) })) } };
  const log = createPieceLog({ value, out: { log() {} } });
  for (const k of ['video', 'audio']) for (let i = 20; i < 30; i += 1) {
    log.add(value.muxl.tracks[k === 'video' ? 0 : 1].segments[i].ref.$link, { buf: new ArrayBuffer(1), source: 'PDS', ms: 100, pdsAt: 3, pdsWhy: 'missing' });
  }
  assert.match(log.summary(), /missing on the app: 20 \(20s to 29s picture, 20s to 29s sound\)/);
});
