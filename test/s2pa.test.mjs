// Signed videos (S2PA, claude/s2pa-video-plan.md S8 to S11, S16, S19; moved from Raku's tests Dec 1 2026): the host's check of a piece's signature (s2pa.js,
// s2pa-check.js, @noble/curves) and whose it is by the signer's PLC history; the piece answers' `segment` (protocol.js).
// The fixtures: one real signed second of "Doodle-Oop" (its sound, signed by thunderbirdwine.bsky.social's #s2pa key)
// and thunderbirdwine's PLC history as of Nov 30 2026 (the s2pa key added at 14:20:24 UTC).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { readSignature, whoSigned } from '../src/s2pa.js';
import { pieceSource } from '../src/protocol.js';

const fixture = (f) => fileURLToPath(new URL(`./fixtures/s2pa/${f}`, import.meta.url));
const PIECE = new Uint8Array(readFileSync(fixture('doodle-oop-sound-0001.bin')));
const AUDIT = JSON.parse(readFileSync(fixture('thunderbirdwine-audit.json'), 'utf8'));
const DID = 'did:plc:joer5rzmwgec3dkr4srfmq45';
const KEY = 'did:key:zQ3shVVEy3EdWWKN5J2EKhQPrGoEL78DmhPzixhHioB7N5ZX5';
const host = (over = {}) => ({ audit: async (did) => { assert.equal(did, DID); return AUDIT; }, handle: async () => 'thunderbirdwine.bsky.social', ...over });

test('a signed second: its signature checks, by thunderbirdwine\'s s2pa key', async () => {
  assert.deepEqual(await readSignature(PIECE), { ok: true, did: DID, didKey: KEY });
});

test('whose: listed as #s2pa when the record was made → by, handle, key; before the key was added → not-listed', async () => {
  const sig = await readSignature(PIECE);
  assert.deepEqual(await whoSigned(sig, '2026-12-01T18:00:00.000Z', host()), { by: DID, handle: 'thunderbirdwine.bsky.social', key: 's2pa' });
  assert.deepEqual(await whoSigned(sig, '2026-11-30T14:00:00.000Z', host()), { error: 'not-listed' }, 'a record dated before the key was listed');
  assert.deepEqual(await whoSigned(sig, undefined, host()), { error: 'not-listed' }, 'no date');
});

test('the history unreadable → not-checked (no mark); the handle unreadable → still signed, by the DID', async () => {
  const sig = await readSignature(PIECE);
  assert.deepEqual(await whoSigned(sig, '2026-12-01T18:00:00.000Z', host({ audit: async () => { throw new Error('offline'); } })), { error: 'not-checked' });
  assert.deepEqual(await whoSigned(sig, '2026-12-01T18:00:00.000Z', host({ handle: async () => { throw new Error('x'); } })), { by: DID, handle: null, key: 's2pa' });
});

test('any listed name counts (S19), and a removed key still counts for records made while it was listed (S11)', async () => {
  const sig = await readSignature(PIECE);
  const op = (vm, createdAt) => ({ did: DID, nullified: false, createdAt, operation: { type: 'plc_operation', verificationMethods: vm } });
  const renamed = [...AUDIT.slice(0, 3), op({ atproto: AUDIT[2].operation.verificationMethods.atproto, video: KEY }, '2026-11-30T14:20:24.074Z'), op({ atproto: 'did:key:zQ3shX' }, '2027-01-10T00:00:00.000Z')];
  assert.equal((await whoSigned(sig, '2026-12-01T00:00:00.000Z', host({ audit: async () => renamed }))).key, 'video');
  assert.deepEqual(await whoSigned(sig, '2027-02-01T00:00:00.000Z', host({ audit: async () => renamed })), { error: 'not-listed' }, 'made after it was removed');
});

test('unsigned and broken pieces', async () => {
  const size = new DataView(PIECE.buffer, PIECE.byteOffset).getUint32(0);
  const bare = PIECE.slice(size);   // the same second without its C2PA box
  assert.deepEqual(await readSignature(bare), { ok: false, error: 'unsigned' });
  assert.deepEqual(await whoSigned(await readSignature(bare), '2026-12-01T00:00:00.000Z', host()), { error: 'unsigned' });
  const media = PIECE.slice(); media[media.length - 50] ^= 1;
  assert.deepEqual(await readSignature(media), { ok: false, error: 'broken' }, 'a byte of the sound changed');
  const sig = PIECE.slice(); sig[size - 30] ^= 1;
  assert.deepEqual(await readSignature(sig), { ok: false, error: 'broken' }, 'a byte of the signature changed');
  assert.deepEqual(await readSignature(new Uint8Array([0, 0, 0, 8, 117, 117, 105, 100])), { ok: false, error: 'unsigned' }, 'junk');
});

test('a piece request knows a one-second piece from index.json, the header and the inits', () => {
  const blob = (c) => ({ $type: 'blob', ref: { $link: c }, mimeType: 'video/mp4', size: 10 });
  const uri = `at://${DID}/cafe.thunderbird.video.track/3abc`;
  const given = { uri, did: DID, value: { muxl: { index: blob('bafkreiaindex'), header: blob('bafkreiaheader'), tracks: [{ init: blob('bafkreiainit'), segments: [blob('bafkreiaseg1'), blob('bafkreiaseg2')] }] } } };
  for (const [cid, segment] of [['bafkreiaindex', false], ['bafkreiaheader', false], ['bafkreiainit', false], ['bafkreiaseg2', true]]) {
    assert.equal(pieceSource({ cid, from: uri }, given).segment, segment, cid);
  }
});
