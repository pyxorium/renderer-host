// One video's talk with Clips (session.js) and the player's plain helpers (player.js): the record on every ready, the
// three requests answered, nothing else; the owner's words (RH12).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createClipsSession } from '../src/session.js';
import { READY, UP } from '../src/protocol.js';
import { rawCid } from '../src/pinned.js';
import { rakuLink, linkAskText, parseRecordUri, PLAYER_WORDS, RAKU } from '../src/player.js';

const SIGNED = new Uint8Array(readFileSync(fileURLToPath(new URL('./fixtures/s2pa/doodle-oop-sound-0001.bin', import.meta.url))));
const AUDIT = JSON.parse(readFileSync(fileURLToPath(new URL('./fixtures/s2pa/thunderbirdwine-audit.json', import.meta.url)), 'utf8'));
const P = 'did:plc:rqbqpaaluty5v47jwciowpik';
const URI = `at://${P}/cafe.thunderbird.video.track/3n3l4rodhakw5`;

async function setup() {
  const cid = await rawCid(SIGNED);
  const blob = { $type: 'blob', ref: { $link: cid }, size: SIGNED.length };
  const value = { title: 'Doodle-Oop', createdAt: '2026-11-30T15:00:00.000Z', muxl: { tracks: [{ segments: [blob] }] },
    links: [{ label: 'JamBase: Central Jazz 2018', url: 'https://www.jambase.com/article/central-jazz-summer-festival-announces-2018-lineup' }] };
  const posted = [], shown = [];
  let payloads = 0;
  const s = createClipsSession({ given: { uri: URI, did: P, value },
    payload: async () => { payloads += 1; return { uri: URI, value }; },
    post: (p) => posted.push(p), showLink: (l) => shown.push(l),
    files: { get: async (pds, did, c, budget) => { budget.left -= SIGNED.length; return SIGNED.slice().buffer; } },
    resolver: { account: async () => ({ pds: 'https://pds.example.net' }), plcAudit: async () => AUDIT, checkedHandle: async () => 'thunderbirdwine.bsky.social' } });
  return { s, cid, posted, shown, payloads: () => payloads };
}

test('every ready is answered with the record (a reloaded tile asks again)', async () => {
  const t = await setup();
  await t.s.receive({ action: READY });
  await t.s.receive({ action: READY });
  assert.equal(t.payloads(), 2);
  assert.deepEqual(t.posted.map((p) => p.uri), [URI, URI]);
});

test('a piece: its bytes, then whose signature it is', async () => {
  const t = await setup();
  await t.s.receive({ action: UP, payload: { piece: t.cid, from: URI } });
  assert.ok(t.posted[0].bytes);
  assert.deepEqual(t.posted[1].signed, { by: 'did:plc:joer5rzmwgec3dkr4srfmq45', handle: 'thunderbirdwine.bsky.social', key: 's2pa' });
});

test('a link: shown in the box; open, get and audio requests: not answered; after stop: nothing', async () => {
  const t = await setup();
  await t.s.receive({ action: UP, payload: { link: 'https://www.jambase.com/article/central-jazz-summer-festival-announces-2018-lineup', from: URI } });
  assert.equal(t.shown[0].label, 'JamBase: Central Jazz 2018');
  await t.s.receive({ action: UP, payload: { open: URI } });
  await t.s.receive({ action: UP, payload: { get: URI } });
  await t.s.receive({ action: UP, payload: { audio: t.cid, from: URI } });
  await t.s.receive({ action: 'tiles-protocol-up-something-else' });
  await t.s.receive(null);
  assert.deepEqual(t.posted, []);
  t.s.stop();
  await t.s.receive({ action: READY });
  await t.s.receive({ action: UP, payload: { piece: t.cid, from: URI } });
  assert.deepEqual(t.posted, []);
});

test('the owner\'s words (RH12), and the links', () => {
  assert.equal(`✓ ${PLAYER_WORDS.caption} ${PLAYER_WORDS.openInRaku}`, '✓ Record played here via Clips, an embedded web tile. Open the record in Raku ↗');
  assert.equal(linkAskText('JamBase: Central Jazz 2018'), 'This video asks to open a link from its record: JamBase: Central Jazz 2018');
  assert.equal(linkAskText(''), 'This video asks to open a link from its record.');
  assert.equal(rakuLink(URI), `${RAKU}#t=at%3A%2F%2Fdid%3Aplc%3Arqbqpaaluty5v47jwciowpik%2Fcafe.thunderbird.video.track%2F3n3l4rodhakw5&a=0`);
  assert.deepEqual(parseRecordUri(URI), { actor: P, collection: 'cafe.thunderbird.video.track', rkey: '3n3l4rodhakw5' });
  assert.deepEqual(parseRecordUri('at://pyxorium.com/cafe.thunderbird.video.track/3n3l4rodhakw5').actor, 'pyxorium.com');
  for (const bad of ['https://x.example/', 'at://did:plc:x', 'at://a/b', '', null]) assert.equal(parseRecordUri(bad), null, String(bad));
});
