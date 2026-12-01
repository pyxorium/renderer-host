// The host's answers (answers.js; moved out of Raku's app.js, Dec 1 2026): pictures, a video's pieces with their CID
// and S2PA checks, links. The fixtures: one real signed second of "Doodle-Oop" (its sound) and thunderbirdwine's PLC
// history as of Nov 30 2026 (as test/s2pa.test.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createAnswers } from '../src/answers.js';
import { HOST_LIMITS } from '../src/protocol.js';
import { rawCid } from '../src/pinned.js';
import { NetError } from '../src/net.js';

const fixture = (f) => fileURLToPath(new URL(`./fixtures/s2pa/${f}`, import.meta.url));
const SIGNED = new Uint8Array(readFileSync(fixture('doodle-oop-sound-0001.bin')));
const AUDIT = JSON.parse(readFileSync(fixture('thunderbirdwine-audit.json'), 'utf8'));
const SIGNER = 'did:plc:joer5rzmwgec3dkr4srfmq45';
const P = 'did:plc:rqbqpaaluty5v47jwciowpik';
const URI = `at://${P}/cafe.thunderbird.video.track/3n3l4rodhakw5`;
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...new Array(40).fill(7)]);
const SVG = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
const INIT = new TextEncoder().encode('an init segment, unsigned');
const UNSIGNED = SIGNED.slice(new DataView(SIGNED.buffer, SIGNED.byteOffset).getUint32(0));   // the same second without its C2PA box
const blob = (cid, size) => ({ $type: 'blob', ref: { $link: cid }, mimeType: 'application/octet-stream', size });

async function setup({ createdAt = '2026-11-30T15:00:00.000Z', served = {}, audit = async () => AUDIT, links } = {}) {
  const cids = {};
  for (const [k, bytes] of Object.entries({ signed: SIGNED, unsigned: UNSIGNED, init: INIT, png: PNG, svg: SVG })) cids[k] = await rawCid(bytes);
  const bytesOf = { [cids.signed]: SIGNED, [cids.unsigned]: UNSIGNED, [cids.init]: INIT, [cids.png]: PNG, [cids.svg]: SVG };
  const value = { title: 'Doodle-Oop', createdAt, poster: blob(cids.png, PNG.length), imageBlob: blob(cids.svg, SVG.length),
    muxl: { index: blob(cids.init, INIT.length), tracks: [{ init: blob(cids.init, INIT.length), segments: [blob(cids.signed, SIGNED.length), blob(cids.unsigned, UNSIGNED.length)] }] },
    links: links || [{ label: 'JamBase: Central Jazz 2018', url: 'https://www.jambase.com/article/central-jazz-summer-festival-announces-2018-lineup' }] };
  const given = { uri: URI, did: P, value };
  const posted = [], fetched = [], shown = [], audits = [];
  const files = { async get(pds, did, cid, budget) {
    fetched.push({ pds, did, cid, left: budget.left });
    if (served[cid] instanceof Error) throw served[cid];
    const b = served[cid] || bytesOf[cid];
    if (!b) return null;
    budget.left -= b.byteLength;
    return b.slice().buffer;
  } };
  const resolver = { account: async (did) => ({ pds: `https://pds.for.${did.slice(8, 12)}.example.net` }),
    plcAudit: async (did) => { audits.push(did); return audit(did); }, checkedHandle: async (did) => (did === SIGNER ? 'thunderbirdwine.bsky.social' : null) };
  let live = true;
  const answers = createAnswers({ given, files, resolver, post: (payload, transfer) => posted.push({ payload, transfer }), begin: () => () => live, showLink: (l) => shown.push(l) });
  return { answers, cids, posted, fetched, shown, audits, given, stop: () => { live = false; } };
}

test('a signed second: handed over (CID checked), then whose signature it is, in its own message', async () => {
  const s = await setup();
  await s.answers.piece({ cid: s.cids.signed, from: URI });
  assert.equal(s.posted.length, 2);
  const [got, signed] = s.posted;
  assert.equal(got.payload.gotPiece, s.cids.signed);
  assert.equal(got.payload.from, URI);
  assert.deepEqual(new Uint8Array(got.payload.bytes), SIGNED);
  assert.deepEqual(got.transfer, [got.payload.bytes], 'the bytes handed over, not copied');
  assert.deepEqual(signed.payload, { pieceSigned: s.cids.signed, from: URI, signed: { by: SIGNER, handle: 'thunderbirdwine.bsky.social', key: 's2pa' } });
  assert.deepEqual(s.audits, [SIGNER]);
  assert.equal(s.fetched[0].did, P, 'from the record\'s account');
  assert.equal(s.fetched[0].left, HOST_LIMITS.pieceMaxBytes);
});

test('a record dated before the key was listed: not-listed; the history unreadable: not-checked', async () => {
  const early = await setup({ createdAt: '2026-11-30T12:00:00.000Z' });
  await early.answers.piece({ cid: early.cids.signed, from: URI });
  assert.deepEqual(early.posted[1].payload.signed, { error: 'not-listed' });
  const offline = await setup({ audit: async () => { throw new Error('offline'); } });
  await offline.answers.piece({ cid: offline.cids.signed, from: URI });
  assert.ok(offline.posted[0].payload.bytes, 'the piece still goes');
  assert.deepEqual(offline.posted[1].payload.signed, { error: 'not-checked' });
});

test('an unsigned second: unsigned; an init (not a one-second piece): no signature message', async () => {
  const s = await setup();
  await s.answers.piece({ cid: s.cids.unsigned, from: URI });
  assert.deepEqual(s.posted[1].payload.signed, { error: 'unsigned' });
  const t = await setup();
  await t.answers.piece({ cid: t.cids.init, from: URI });
  assert.equal(t.posted.length, 1);
  assert.ok(t.posted[0].payload.bytes);
  assert.deepEqual(t.audits, []);
});

test('pieces refused: not listed, from another record, changed bytes, too big, the allowance spent, a failed download', async () => {
  const SIGNED_CID = await rawCid(SIGNED);
  const s = await setup();
  await s.answers.piece({ cid: s.cids.png, from: URI });
  assert.deepEqual(s.posted.pop().payload, { gotPiece: s.cids.png, from: URI, error: 'not-allowed' }, 'the poster is a picture, not a piece');
  await s.answers.piece({ cid: s.cids.signed, from: `${URI}x` });
  assert.equal(s.posted.pop().payload.error, 'not-allowed', 'from another record');
  assert.equal(s.fetched.length, 0, 'nothing fetched for a refused request');

  const tampered = SIGNED.slice(); tampered[tampered.length - 9] ^= 1;
  const changed = await setup({ served: { [SIGNED_CID]: tampered } });
  await changed.answers.piece({ cid: SIGNED_CID, from: URI });
  assert.deepEqual(changed.posted.map((p) => p.payload.error), ['changed'], 'a changed piece is refused, and no signature message follows');
  assert.deepEqual(changed.audits, []);

  const spent = await setup();
  spent.answers.pieces.budget.left = 10;
  await spent.answers.piece({ cid: SIGNED_CID, from: URI });
  assert.equal(spent.posted.pop().payload.error, 'too-many', 'the allowance per load');
  const big = await setup();
  big.given.value.muxl.tracks[0].segments[0].size = HOST_LIMITS.pieceMaxBytes + 1;
  await big.answers.piece({ cid: SIGNED_CID, from: URI });
  assert.equal(big.posted.pop().payload.error, 'too-big', 'by the size the record declares');
  const tooLarge = await setup({ served: { [SIGNED_CID]: new NetError('too-large', 'big') } });
  await tooLarge.answers.piece({ cid: SIGNED_CID, from: URI });
  assert.equal(tooLarge.posted.pop().payload.error, 'too-big', 'larger than declared, stopped while downloading');
  const broke = await setup({ served: { [SIGNED_CID]: new NetError('network', 'x') } });
  await broke.answers.piece({ cid: SIGNED_CID, from: URI });
  assert.equal(broke.posted.pop().payload.error, 'not-found');
});

test('the allowance counts the bytes fetched', async () => {
  const s = await setup();
  const before = s.answers.pieces.budget.left;
  await s.answers.piece({ cid: s.cids.signed, from: URI });
  assert.equal(s.answers.pieces.budget.left, before - SIGNED.length);
});

test('nothing is sent once the host says the renderer is gone (reloaded, closed)', async () => {
  const s = await setup();
  s.stop();
  await s.answers.piece({ cid: s.cids.signed, from: URI });
  await s.answers.picture({ cid: s.cids.png, from: URI });
  assert.deepEqual(s.posted, []);
});

test('pictures: one the record lists, a real picture by its bytes; SVG refused; not listed refused; at most getMax', async () => {
  const s = await setup();
  await s.answers.picture({ cid: s.cids.png, from: URI });
  const got = s.posted.pop().payload;
  assert.equal(got.gotPicture, s.cids.png);
  assert.equal(got.type, 'image/png');
  assert.deepEqual(new Uint8Array(got.bytes), PNG);
  assert.equal(s.fetched.pop().left, HOST_LIMITS.pictureMaxBytes);
  await s.answers.picture({ cid: s.cids.svg, from: URI });
  assert.equal(s.posted.pop().payload.error, 'not-a-picture', 'listed, but an SVG');
  await s.answers.picture({ cid: 'bafkreinotlistedanywhereaaaaaaaaaaaaa', from: URI });
  assert.equal(s.posted.pop().payload.error, 'not-allowed');
  for (let i = 0; i < HOST_LIMITS.getMax; i += 1) await s.answers.picture({ cid: s.cids.png, from: URI });
  assert.equal(s.posted.pop().payload.error, 'too-many', 'shares the allowance with record reads');
});

test('links: only one the record lists, exactly as written, shown to the viewer; at most linkMax; none within a second', async () => {
  const s = await setup();
  const url = 'https://www.jambase.com/article/central-jazz-summer-festival-announces-2018-lineup';
  s.answers.link({ url, from: URI });
  assert.deepEqual(s.shown, [{ url, label: 'JamBase: Central Jazz 2018' }]);
  s.answers.link({ url, from: URI });
  assert.equal(s.shown.length, 1, 'the gate: not within a second of the last');
  s.answers.link({ url: 'https://evil.example/', from: URI });
  s.answers.link({ url: `${url}/`, from: URI });
  assert.equal(s.shown.length, 1);
  assert.deepEqual(s.posted, [], 'a link is never answered to the tile');
  const many = await setup();
  const gated = createAnswers({ given: many.given, files: {}, resolver: {}, post() {}, showLink: (l) => many.shown.push(l),
    gate: { take: () => true } });
  for (let i = 0; i < HOST_LIMITS.linkMax + 3; i += 1) gated.link({ url, from: URI });
  assert.equal(many.shown.length, HOST_LIMITS.linkMax);
  const plain = await setup({ links: [{ label: 'p', url: 'http://plain.example/' }] });
  plain.answers.link({ url: 'http://plain.example/', from: URI });
  assert.deepEqual(plain.shown, [], 'https only');
});

test('a host can share its own allowances (Raku shares gets, gate and seen with the requests it answers itself)', async () => {
  const s = await setup();
  const seen = new Map();
  const gets = { take: () => false };
  const shared = createAnswers({ given: s.given, files: {}, resolver: {}, post: (p) => s.posted.push({ payload: p }), seen, gets });
  assert.equal(shared.seen, seen);
  await shared.picture({ cid: s.cids.png, from: URI });
  assert.equal(s.posted.pop().payload.error, 'not-allowed', 'the shared seen map has no records yet');
  seen.set(URI, { did: P, value: s.given.value });
  await shared.picture({ cid: s.cids.png, from: URI });
  assert.equal(s.posted.pop().payload.error, 'too-many', 'the shared allowance');
});
