// The account lookups (resolver.js, ported from Raku's resolve.js): a DID's document, handles checked both ways, a
// record, a did:plc's history kept once, did:web, and failures.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createResolver } from '../src/resolver.js';

const P = 'did:plc:rqbqpaaluty5v47jwciowpik', T = 'did:plc:joer5rzmwgec3dkr4srfmq45';
const PDS = 'https://meadow.us-east.host.bsky.network';
function net() {
  const calls = [];
  const docs = {
    [P]: { id: P, alsoKnownAs: ['at://pyxorium.com'], service: [{ id: '#atproto_pds', type: 'AtprotoPersonalDataServer', serviceEndpoint: `${PDS}/` }] },
    [T]: { id: T, alsoKnownAs: ['at://thunderbirdwine.bsky.social'], service: [{ id: `${T}#atproto_pds`, serviceEndpoint: 'https://brittlegill.us-west.host.bsky.network' }] },
  };
  const handles = { 'pyxorium.com': P, 'thunderbirdwine.bsky.social': 'did:plc:aaaaaaaaaaaaaaaaaaaaaaaa' };   // the second points elsewhere
  const fetchImpl = async (url) => {
    calls.push(url);
    const u = new URL(url);
    if (u.hostname === 'plc.directory' && u.pathname.endsWith('/log/audit')) return Response.json([{ did: T, createdAt: '2026-06-18T13:12:00Z', operation: {} }]);
    if (u.hostname === 'plc.directory') { const d = docs[u.pathname.slice(1)]; return d ? Response.json(d) : Response.json({}, { status: 404 }); }
    if (u.hostname === 'example.org' && u.pathname === '/.well-known/did.json') return Response.json({ id: 'did:web:example.org', service: [{ id: '#atproto_pds', serviceEndpoint: 'https://pds.example.org' }] });
    if (u.pathname.endsWith('resolveHandle')) { const d = handles[u.searchParams.get('handle')]; return d ? Response.json({ did: d }) : Response.json({ error: 'x' }, { status: 400 }); }
    if (u.pathname.endsWith('getRecord')) {
      if (u.searchParams.get('rkey') === 'gone') return Response.json({ error: 'RecordNotFound' }, { status: 400 });
      return Response.json({ uri: `at://${u.searchParams.get('repo')}/${u.searchParams.get('collection')}/${u.searchParams.get('rkey')}`, cid: 'bafyreix', value: { title: 'Doodle-Oop' } });
    }
    return new Response('', { status: 404 });
  };
  return { calls, fetchImpl };
}

test('an account: its server from its DID document (the trailing slash dropped), its handle unchecked', async () => {
  const { fetchImpl } = net();
  const r = createResolver({ fetchImpl });
  assert.deepEqual(await r.account(P), { did: P, handle: 'pyxorium.com', pds: PDS });
  assert.equal((await r.account('did:web:example.org')).pds, 'https://pds.example.org');
  await assert.rejects(r.account('did:plc:bbbbbbbbbbbbbbbbbbbbbbbb'), (e) => e.code === 'no-account');
  await assert.rejects(r.account('did:example:x'), (e) => e.code === 'bad-did');
});

test('a handle is shown only when it points back to the same DID', async () => {
  const r = createResolver({ fetchImpl: net().fetchImpl });
  assert.equal(await r.checkedHandle(P), 'pyxorium.com');
  assert.equal(await r.checkedHandle(T), null, 'thunderbirdwine\'s handle points elsewhere in this stand-in');
  assert.equal(await r.didFor('pyxorium.com'), P);
  assert.equal(await r.didFor(P), P);
});

test('a record from its account\'s own server; a missing one is not-found', async () => {
  const { fetchImpl, calls } = net();
  const r = createResolver({ fetchImpl });
  const rec = await r.record(P, 'cafe.thunderbird.video.track', '3n3l4rodhakw5');
  assert.equal(rec.value.title, 'Doodle-Oop');
  assert.ok(calls.some((c) => c.startsWith(`${PDS}/xrpc/com.atproto.repo.getRecord?repo=`)));
  await assert.rejects(r.record(P, 'cafe.thunderbird.video.track', 'gone'), (e) => e.code === 'not-found');
});

test('a did:plc\'s history: read once and kept; none for did:web', async () => {
  const { fetchImpl, calls } = net();
  const r = createResolver({ fetchImpl });
  const [a, b] = await Promise.all([r.plcAudit(T), r.plcAudit(T)]);
  assert.equal(a, b);
  assert.equal(calls.filter((c) => c.endsWith('/log/audit')).length, 1);
  await r.plcAudit(T);
  assert.equal(calls.filter((c) => c.endsWith('/log/audit')).length, 1, 'kept');
  await assert.rejects(r.plcAudit('did:web:example.org'), (e) => e.code === 'bad-did');
});

test('only https and public hosts (net.js): a private account server is refused', async () => {
  const fetchImpl = async () => Response.json({ id: P, service: [{ id: '#atproto_pds', serviceEndpoint: 'https://127.0.0.1' }] });
  const r = createResolver({ fetchImpl });
  const { pds } = await r.account(P);
  await assert.rejects(r.record(P, 'c.d', 'k'), (e) => e.code === 'private');
  assert.equal(pds, 'https://127.0.0.1');
});
