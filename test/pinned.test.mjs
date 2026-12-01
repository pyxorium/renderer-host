// The pinned loader (moved from Raku's test/tables.test.mjs, Dec 1 2026): only pinned tiles, only the pinned record,
// only the pinned bytes; and the collection and limits a host may pass.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createPinnedLoader, rawCid, TileChanged, TILE_COLLECTION, PINNED_LIMITS } from '../src/pinned.js';
import { CLIPS } from '../src/clips.js';

function fakeNet({ recordCid, files }) {
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(url);
    const u = new URL(url);
    if (u.pathname.endsWith('getRecord')) {
      const resources = Object.fromEntries(Object.entries(files).map(([p, f]) => [p, { src: { $type: 'blob', ref: { $link: f.cid }, size: f.bytes.length }, 'content-type': 'text/html' }]));
      return Response.json({ uri: 'x', cid: recordCid, value: { tile: { name: 'Clips', resources } } });
    }
    if (u.pathname.endsWith('getBlob')) {
      const f = Object.values(files).find((x) => x.cid === u.searchParams.get('cid'));
      return f ? new Response(f.served || f.bytes) : new Response('', { status: 404 });
    }
    return new Response('', { status: 404 });
  };
  return { fetchImpl, calls };
}
const resolver = { account: async () => ({ pds: 'https://pds.example.com' }) };
class FakeTile { constructor(ship, url, manifest, loader) { Object.assign(this, { url, manifest, loader }); } }

test('the pinned loader: only pinned tiles, only the pinned record, only the pinned bytes', async () => {
  const page = new TextEncoder().encode('<p>clips</p>');
  const other = new TextEncoder().encode('console.log(1)');
  const pin = CLIPS;
  const files = { '/': { bytes: page, cid: await rawCid(page) }, '/x.js': { bytes: other, cid: await rawCid(other), served: new TextEncoder().encode('tampered') } };
  const { fetchImpl, calls } = fakeNet({ recordCid: pin.cid, files });
  const loader = createPinnedLoader({ Tile: FakeTile, pins: [pin], resolver, fetchImpl });
  assert.equal(await loader.load('at://did:plc:aaaaaaaaaaaaaaaaaaaaaaaa/ing.dasl.masl/x', {}), false, 'not on the list');
  assert.equal(calls.length, 0);
  const tile = await loader.load(pin.uri, {});
  assert.equal(tile.manifest.name, 'Clips');
  const ok = await tile.loader.resolvePath('/');
  assert.equal(ok.ok, true);
  assert.equal(new TextDecoder().decode(ok.body), '<p>clips</p>');
  assert.equal((await tile.loader.resolvePath('/x.js')).ok, false, 'bytes that are not the pinned ones are refused');
  assert.equal((await tile.loader.resolvePath('/missing')).ok, false);
  const changed = createPinnedLoader({ Tile: FakeTile, pins: [pin], resolver, fetchImpl: fakeNet({ recordCid: 'bafyreichanged', files }).fetchImpl });
  await assert.rejects(changed.load(pin.uri, {}), TileChanged, 'a republished (changed) record is refused');
  assert.match(await rawCid(page), /^bafkrei[a-z2-7]{52}$/);
});

test('the defaults are Raku\'s: tiles are ing.dasl.masl records; a file in a minute, a record in ten seconds, at most 2 MB', async () => {
  assert.equal(TILE_COLLECTION, 'ing.dasl.masl');
  assert.deepEqual({ ...PINNED_LIMITS }, { fileMs: 60000, lookupMs: 10000, recordBytes: 2 * 1024 * 1024 });
  const pin = { uri: 'at://did:plc:aaaaaaaaaaaaaaaaaaaaaaaa/other.collection/x', cid: 'bafyreix' };
  const { fetchImpl, calls } = fakeNet({ recordCid: pin.cid, files: {} });
  assert.equal(await createPinnedLoader({ Tile: FakeTile, pins: [pin], resolver, fetchImpl }).load(pin.uri, {}), false, 'not a tile record');
  assert.equal(calls.length, 0);
});
