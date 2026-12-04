// Where each piece came from (renderer-host 0.4.0; Round B of mixed sources, claude/muxl-mixed-sources-notes.md, MX13
// to MX16): every { gotPiece, bytes } answer carries source: { name, kind }, so Clips can draw its source line when a
// video's pieces came from more than one place. kind 'pds' names "<handle>'s PDS" (or the server's host name); kind
// 'other' names the other source (its host name, or the name the host gives).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createAnswers, sourceName } from '../src/answers.js';
import { rawCid } from '../src/pinned.js';
import * as all from '../src/index.js';

const fixture = (f) => fileURLToPath(new URL(`./fixtures/s2pa/${f}`, import.meta.url));
const SIGNED = new Uint8Array(readFileSync(fixture('doodle-oop-sound-0001.bin')));
const AUDIT = JSON.parse(readFileSync(fixture('thunderbirdwine-audit.json'), 'utf8'));
const P = 'did:plc:rqbqpaaluty5v47jwciowpik';
const URI = `at://${P}/cafe.thunderbird.video.track/3n3l4rodhakw5`;
const APP = 'https://muxl-pieces-lab.fly.dev';
const PIC = new TextEncoder().encode('a picture second, unsigned');
const INIT = new TextEncoder().encode('an init segment');
const blob = (cid, size) => ({ $type: 'blob', ref: { $link: cid }, mimeType: 'application/octet-stream', size });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const broken = (b) => { const c = b.slice(); c[Math.floor(c.length / 2)] ^= 0xff; return c; };

// app: { [cid]: bytes | undefined (404) }; handle: what checkedHandle answers for the record's account (after handleMs)
async function setup({ app = {}, withOther = false, other = {}, handle = 'pyxorium.com', handleMs = 0, nameMs, account = 'https://meadow.us-east.host.bsky.network' } = {}) {
  const cids = { signed: await rawCid(SIGNED), pic: await rawCid(PIC), init: await rawCid(INIT) };
  const real = { [cids.signed]: SIGNED, [cids.pic]: PIC, [cids.init]: INIT };
  const value = { title: 'Doodle-Oop', createdAt: '2026-11-30T15:00:00.000Z',
    muxl: { index: blob(cids.init, INIT.length), tracks: [
      { kind: 'video', init: blob(cids.init, INIT.length), segments: [blob(cids.pic, PIC.length)] },
      { kind: 'audio', init: blob(cids.init, INIT.length), segments: [blob(cids.signed, SIGNED.length)] }] } };
  const posted = [], handles = [];
  const files = { async get(host, did, cid, budget) {
    await sleep(3);
    const b = real[cid];
    if (!b) return null;
    budget.left -= b.byteLength;
    return b.slice().buffer;
  } };
  const fetchImpl = async (url) => {
    await sleep(2);
    const cid = url.split('/').pop();
    const a = cid in app ? app[cid] : real[cid];
    if (!a) return new Response('not here', { status: 404 });
    return new Response(a, { status: 200 });
  };
  const resolver = { account: async () => ({ pds: account }), plcAudit: async () => AUDIT,
    checkedHandle: async (did) => { handles.push(did); await sleep(handleMs); return did === P ? handle : null; } };
  const answers = createAnswers({ given: { uri: URI, did: P, value }, files, resolver, ...(nameMs !== undefined ? { nameMs } : {}),
    post: (payload, transfer) => posted.push({ payload, transfer }),
    ...(withOther ? { other: { base: APP, fetchImpl, raceMs: 60, log: { log() {} }, ...other } } : {}) });
  const got = () => posted.filter((p) => 'gotPiece' in p.payload).map((p) => p.payload);
  return { answers, cids, posted, got, handles };
}

test('PDS only (no other source): every piece says it came from "<handle>\'s PDS", looked up once', async () => {
  const s = await setup();
  await s.answers.piece({ cid: s.cids.init, from: URI });
  await s.answers.piece({ cid: s.cids.pic, from: URI });
  await s.answers.piece({ cid: s.cids.signed, from: URI });
  const got = s.got();
  assert.equal(got.length, 3);
  for (const g of got) {
    assert.ok(g.bytes, 'the bytes still go');
    assert.deepEqual(g.source, { name: "pyxorium.com's PDS", kind: 'pds' });
  }
  assert.deepEqual(s.handles.filter((d) => d === P), [P], 'the handle looked up once for the record\'s account, not per piece (the signer\'s is the signature\'s own)');
  assert.equal(s.posted.find((p) => 'pieceSigned' in p.payload).payload.source, undefined, 'the signature message unchanged');
});

test('a handle that doesn\'t check, or answers too slowly: the PDS\'s own host name, the same for every piece', async () => {
  const none = await setup({ handle: null });
  await none.answers.piece({ cid: none.cids.pic, from: URI });
  assert.deepEqual(none.got()[0].source, { name: 'meadow.us-east.host.bsky.network', kind: 'pds' });

  const slow = await setup({ handleMs: 200, nameMs: 20 });
  const t0 = Date.now();
  await slow.answers.piece({ cid: slow.cids.pic, from: URI });
  assert.ok(Date.now() - t0 < 150, 'the piece doesn\'t wait for a slow handle');
  await sleep(250);
  await slow.answers.piece({ cid: slow.cids.signed, from: URI });
  assert.deepEqual(slow.got().map((g) => g.source.name), ['meadow.us-east.host.bsky.network', 'meadow.us-east.host.bsky.network'],
    'one name per account for the whole video, even once the handle arrives');
});

test('mixed: the other source\'s pieces say so by its host name, the PDS\'s fallbacks by the PDS\'s name', async () => {
  const cids = { pic: await rawCid(PIC), signed: await rawCid(SIGNED) };
  const s = await setup({ withOther: true, app: { [cids.pic]: undefined } });   // the picture missing on the app
  await s.answers.piece({ cid: s.cids.signed, from: URI });
  await s.answers.piece({ cid: s.cids.pic, from: URI });
  const [sound, pic] = s.got();
  assert.deepEqual(sound.source, { name: 'muxl-pieces-lab.fly.dev', kind: 'other' });
  assert.deepEqual(pic.source, { name: "pyxorium.com's PDS", kind: 'pds' });

  const r = await setup({ withOther: true, app: { [cids.signed]: broken(SIGNED) } });   // rejected by the CID check
  await r.answers.piece({ cid: r.cids.signed, from: URI });
  assert.deepEqual(r.got()[0].source, { name: "pyxorium.com's PDS", kind: 'pds' }, 'the copy handed on is the PDS\'s');

  const named = await setup({ withOther: true, other: { name: 'the iroh gateway' } });
  await named.answers.piece({ cid: named.cids.signed, from: URI });
  assert.deepEqual(named.got()[0].source, { name: 'the iroh gateway', kind: 'other' }, 'a name the host gives');
});

test('errors carry no source', async () => {
  const s = await setup();
  await s.answers.piece({ cid: 'bafkreiaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', from: URI });
  const [g] = s.got();
  assert.equal(g.error, 'not-allowed');
  assert.ok(!('source' in g));
});

test('sourceName: plain text, at most 120 characters', () => {
  assert.equal(sourceName("pyxorium.com's PDS"), "pyxorium.com's PDS");
  assert.equal(sourceName('  a\u0000b\nc  '), 'abc');
  assert.equal(sourceName('x'.repeat(121)), '');
  assert.equal(sourceName(''), '');
  assert.equal(sourceName(42), '');
  assert.ok('sourceName' in all, 'from the front door too');
});
