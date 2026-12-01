// The renderer requests and the host's rules (moved from Raku's test/renderers.test.mjs, Dec 1 2026): the wire names,
// the allowances, pictures, a video's pieces and links.
import test from 'node:test';
import assert from 'node:assert/strict';
import { READY, UP, DOWN, HOST_LIMITS, recordPayload, createGetBudget, createOpenGate, readPictureRequest, pictureSource, PICTURE_TYPES,
  sniffPicture, readPieceRequest, pieceSource, createPieceBudget, readLinkRequest, linkAllowed } from '../src/protocol.js';

const TILE_URI = 'at://did:plc:6vxjigxrqizmbo56gojxico3/ing.dasl.masl/3myxm45elkp22';
const BANNER = 'bafkreiforestbannerstandinaaaaaaaaaaa';
const blobRef = (cid) => ({ $type: 'blob', ref: { $link: cid }, mimeType: 'image/jpeg', size: 10 });

const VIDEO = 'cafe.thunderbird.video.track';
const VURI = `at://did:plc:rqbqpaaluty5v47jwciowpik/${VIDEO}/3n3cvideoaaa2`;
const vcid = (t) => `bafkrei${t}${'a'.repeat(52 - t.length)}`;
const vb = (t, size) => ({ $type: 'blob', ref: { $link: vcid(t) }, mimeType: 'application/octet-stream', size });
const video = (over = {}) => ({ uri: VURI, did: 'did:plc:rqbqpaaluty5v47jwciowpik', value: { $type: VIDEO, title: 'Fruits of My Labor', format: 'muxl',
  muxl: { index: vb('index', 58000), header: vb('header', 95000), flat: { cid: vcid('flat'), size: 36332500 },
    tracks: [{ kind: 'video', codec: 'avc1.64001f', init: vb('vinit', 691), segments: [vb('vsega', 400000), vb('vsegb', 410000)] },
      { kind: 'audio', codec: 'mp4a.40.2', init: vb('ainit', 620), segments: [vb('asega', 37000), vb('asegb', 37000)] }] },
  poster: vb('poster', 67000), imageBlob: vb('card', 93000),
  links: [{ label: 'Waxahatchee', url: 'https://www.waxahatchee.com/' }, { label: 'Red Rocks Amphitheatre', url: 'https://www.redrocksonline.com/' }], ...over } });

test('one request at a time: none within a second of the last', () => {
  let t = 0;
  const gate = createOpenGate({ gapMs: 1000, now: () => t });
  assert.equal(gate.take(), true);
  t = 500; assert.equal(gate.take(), false);
  t = 999; assert.equal(gate.take(), false);
  t = 1500; assert.equal(gate.take(), true);
  assert.equal(HOST_LIMITS.gapMs, 1000);
});

test('the wire names are the tiles spec\'s data protocol (tp-data)', () => {
  assert.deepEqual([READY, UP, DOWN], ['tiles-protocol-up-data-ready', 'tiles-protocol-up-data-payload', 'tiles-protocol-down-data-payload']);
});

test('at most HOST_LIMITS.getMax reads per load', () => {
  assert.equal(HOST_LIMITS.getMax, 20);
  const b = createGetBudget({ max: 3 });
  assert.deepEqual([b.take(), b.take(), b.take(), b.take()], [true, true, true, false]);
});

test('a picture request: a blob cid and the at:// record it comes from, nothing else', () => {
  assert.deepEqual(readPictureRequest({ picture: BANNER, from: TILE_URI }), { cid: BANNER, from: TILE_URI });
  for (const bad of [null, 'x', { picture: BANNER }, { from: TILE_URI }, { picture: 'Qm123', from: TILE_URI }, { picture: BANNER, from: 'https://example.com/' },
    { picture: BANNER, from: `at://${'a'.repeat(HOST_LIMITS.openMaxChars)}` }, { picture: `${BANNER} `, from: TILE_URI }, { picture: BANNER, from: 'at://did:plc:x/c/k extra' }]) {
    assert.equal(readPictureRequest(bad), null, JSON.stringify(bad));
  }
});

test('which pictures (PC6): one a record already handed over in this load lists as a blob, from that record only', () => {
  const tileValue = { $type: 'ing.dasl.masl', tile: { name: 'Winter Forest', screenshots: [{ src: '/banner.jpg' }], resources: { '/banner.jpg': { src: blobRef(BANNER) } } } };
  const seen = new Map([
    ['at://did:plc:6vxjigxrqizmbo56gojxico3/cafe.thunderbird.way.place/winter-forest', { did: 'did:plc:6vxjigxrqizmbo56gojxico3', value: { tile: TILE_URI, cid: 'bafyreiplace' } }],
    [TILE_URI, { did: 'did:plc:6vxjigxrqizmbo56gojxico3', value: tileValue }],
  ]);
  assert.deepEqual(pictureSource({ cid: BANNER, from: TILE_URI }, seen), { did: 'did:plc:6vxjigxrqizmbo56gojxico3' });
  assert.equal(pictureSource({ cid: 'bafkreinotlistedanywhereaaaaaaaaaaaaa', from: TILE_URI }, seen), null, 'a blob the record doesn\'t list');
  assert.equal(pictureSource({ cid: BANNER, from: 'at://did:plc:rqbqpaaluty5v47jwciowpik/ing.dasl.masl/3myyjuyr2ja2s' }, seen), null, 'a record not handed over');
  assert.equal(pictureSource({ cid: BANNER, from: 'at://thunderbird.cafe/ing.dasl.masl/3myxm45elkp22' }, seen), null, 'only by the address it was sent with');
  assert.equal(pictureSource({ cid: 'bafyreiplace', from: 'at://did:plc:6vxjigxrqizmbo56gojxico3/cafe.thunderbird.way.place/winter-forest' }, seen), null, 'a CID written as text isn\'t a blob');
  const notBlob = new Map([[TILE_URI, { did: 'did:plc:x', value: { ref: { $link: BANNER } } }]]);
  assert.equal(pictureSource({ cid: BANNER, from: TILE_URI }, notBlob), null, 'a link without $type blob');
  assert.equal(pictureSource({ cid: BANNER, from: TILE_URI }, null), null);
  assert.deepEqual([...PICTURE_TYPES], ['image/png', 'image/jpeg', 'image/webp', 'image/gif'], 'no SVG');
  assert.equal(HOST_LIMITS.pictureMaxBytes, 1024 * 1024, 'at most 1 MB');
});

test('a long video\'s poster (Nov 28): its record lists 562 blobs, the muxl pieces first, as the account\'s server orders them', () => {
  const OTIS = 'at://did:plc:rqbqpaaluty5v47jwciowpik/cafe.thunderbird.video.track/3n3falxkk4kp4';
  const piece = (k, i) => ({ $type: 'blob', ref: { $link: `bafkrei${k}${String(i).padStart(4, 'a')}piece${'a'.repeat(40)}` }, mimeType: 'video/mp4', size: 400000 });
  const POSTER = 'bafkreiotisposterstandinaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', CARD = 'bafkreiotiscardstandinaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
  const value = {   // shorter names first (DAG-CBOR order): muxl before poster and imageBlob
    muxl: { index: piece('x', 0), header: piece('h', 0), tracks: ['v', 'z'].map((k) => ({ kind: k, init: piece(`i${k}`, 0), segments: Array.from({ length: 278 }, (_, i) => piece(k, i)) })) },
    poster: blobRef(POSTER), imageBlob: blobRef(CARD),
  };
  const n = 2 + 2 * 279 + 2;
  assert.equal(n, 562);
  const seen = new Map([[OTIS, { did: 'did:plc:rqbqpaaluty5v47jwciowpik', value }]]);
  assert.deepEqual(pictureSource({ cid: POSTER, from: OTIS }, seen), { did: 'did:plc:rqbqpaaluty5v47jwciowpik' }, 'the poster, after 558 pieces');
  assert.deepEqual(pictureSource({ cid: CARD, from: OTIS }, seen), { did: 'did:plc:rqbqpaaluty5v47jwciowpik' });
  assert.equal(pictureSource({ cid: 'bafkreinotlistedanywhereaaaaaaaaaaaaa', from: OTIS }, seen), null);
});

test('a video renderer\'s { piece }: only a media file its own record lists in muxl, by the address it was sent', () => {
  assert.deepEqual(readPieceRequest({ piece: vcid('vsegb'), from: VURI }), { cid: vcid('vsegb'), from: VURI });
  for (const bad of [{ piece: 'nope', from: VURI }, { piece: vcid('x'), from: 'https://x.example' }, { piece: vcid('x') }, null, 'x']) assert.equal(readPieceRequest(bad), null, JSON.stringify(bad));
  const g = video();
  for (const t of ['index', 'header', 'vinit', 'vsega', 'vsegb', 'ainit', 'asegb']) assert.ok(pieceSource({ cid: vcid(t), from: VURI }, g), t);
  assert.deepEqual(pieceSource({ cid: vcid('vsegb'), from: VURI }, g), { did: 'did:plc:rqbqpaaluty5v47jwciowpik', size: 410000, segment: true });
  for (const t of ['index', 'header', 'vinit', 'ainit']) assert.equal(pieceSource({ cid: vcid(t), from: VURI }, g).segment, false, `${t} isn't a one-second piece (no signature check)`);
  assert.equal(pieceSource({ cid: vcid('poster'), from: VURI }, g), null, 'the poster is a picture request, not a piece');
  assert.equal(pieceSource({ cid: vcid('card'), from: VURI }, g), null);
  assert.equal(pieceSource({ cid: vcid('elsewhere'), from: VURI }, g), null, 'a file the record doesn\'t list');
  assert.equal(pieceSource({ cid: vcid('vsega'), from: `${VURI}x` }, g), null, 'from another record');
  assert.equal(pieceSource({ cid: vcid('vsega'), from: VURI }, video({ muxl: undefined })), null);
  // a song's audio isn't a piece
  assert.equal(pieceSource({ cid: vcid('song'), from: VURI }, { uri: VURI, did: 'did:plc:x', value: { audioBlob: vb('song', 5) } }), null);
});

test('a video renderer\'s allowance: bytes per load, as a tile\'s', () => {
  const b = createPieceBudget({ bytes: 1000 });
  assert.equal(b.take(600), true);
  b.budget.left -= 600;
  assert.equal(b.take(500), false, 'more than is left');
  assert.equal(b.take(400), true);
  b.budget.left -= 400;
  assert.equal(b.take(1), false, 'spent');
});

test('a video renderer\'s { link }: only an https link its own record lists, exactly as written', () => {
  assert.deepEqual(readLinkRequest({ link: 'https://www.redrocksonline.com/', from: VURI }), { url: 'https://www.redrocksonline.com/', from: VURI });
  assert.equal(readLinkRequest({ link: 'https://x.example', from: 'nope' }), null);
  assert.equal(readLinkRequest({ link: 5, from: VURI }), null);
  const g = video();
  assert.deepEqual(linkAllowed({ url: 'https://www.redrocksonline.com/', from: VURI }, g), { url: 'https://www.redrocksonline.com/', label: 'Red Rocks Amphitheatre' });
  assert.equal(linkAllowed({ url: 'https://www.redrocksonline.com', from: VURI }, g), null, 'not exactly as written');
  assert.equal(linkAllowed({ url: 'https://evil.example/', from: VURI }, g), null, 'not listed');
  assert.equal(linkAllowed({ url: 'https://www.redrocksonline.com/', from: `${VURI}x` }, g), null, 'from another record');
  assert.equal(linkAllowed({ url: 'http://plain.example/', from: VURI }, video({ links: [{ label: 'p', url: 'http://plain.example/' }] })), null, 'https only');
  assert.equal(linkAllowed({ url: 'javascript:alert(1)', from: VURI }, video({ links: [{ label: 'j', url: 'javascript:alert(1)' }] })), null);
  assert.equal(linkAllowed({ url: 'https://u:p@x.example/', from: VURI }, video({ links: [{ label: 'u', url: 'https://u:p@x.example/' }] })), null, 'no user names');
  const five = Array.from({ length: 5 }, (_, i) => ({ label: `l${i}`, url: `https://l${i}.example/` }));
  assert.equal(linkAllowed({ url: 'https://l4.example/', from: VURI }, video({ links: five })), null, 'only the first four (the lexicon\'s limit)');
});

test('the limits: Raku\'s numbers', () => {
  assert.deepEqual({ ...HOST_LIMITS }, { openMaxChars: 600, gapMs: 1000, getMax: 20, pictureMaxBytes: 1024 * 1024,
    pieceMaxBytes: 2 * 1024 * 1024, pieceMs: 60 * 1000, pieceLoadBytes: 500 * 1024 * 1024, linkMax: 10 });
});

test('what a renderer is handed: the record as stored and where it came from', () => {
  assert.deepEqual(recordPayload({ did: 'did:plc:x', collection: 'c.d', rkey: 'k', cid: 'bafyreix', value: { a: 1 } }),
    { uri: 'at://did:plc:x/c.d/k', cid: 'bafyreix', did: 'did:plc:x', handle: null, collection: 'c.d', rkey: 'k', value: { a: 1 } });
  assert.equal(recordPayload({ did: 'did:plc:x', handle: 'a.b', collection: 'c.d', rkey: 'k', cid: 5, value: {} }).cid, null);
  assert.deepEqual(recordPayload({ did: 'did:plc:x', collection: 'c.d', rkey: 'k', cid: 'bafyreix', value: {}, host: 'thunderbird.cafe' }).host, { name: 'thunderbird.cafe' }, 'the host\'s own name (RH13)');
  assert.equal('host' in recordPayload({ did: 'did:plc:x', collection: 'c.d', rkey: 'k', cid: 'bafyreix', value: {} }), false, 'left out when not given (as Raku 0.1.0)');
});

test('pictures are told by their bytes; SVG is recognised (and refused by PICTURE_TYPES)', () => {
  const b = (...xs) => new Uint8Array([...xs, ...new Array(16).fill(0)]);
  assert.equal(sniffPicture(b(0x89, 0x50, 0x4e, 0x47)), 'image/png');
  assert.equal(sniffPicture(b(0xff, 0xd8, 0xff)), 'image/jpeg');
  assert.equal(sniffPicture(b(0x47, 0x49, 0x46, 0x38)), 'image/gif');
  assert.equal(sniffPicture(new TextEncoder().encode('  <svg xmlns="http://www.w3.org/2000/svg"></svg>')), 'image/svg+xml');
  assert.equal(PICTURE_TYPES.includes('image/svg+xml'), false);
  assert.equal(sniffPicture(new TextEncoder().encode('hello, world, not a picture')), null);
});
