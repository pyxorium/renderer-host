// A host's answers to a renderer's picture, piece and link requests (claude/renderer-host-module-plan.md, RH2, RH4, RH8).
// Moved out of Raku's src/app.js on Dec 1 2026 (answerPicture, answerPiece, answerLink), the same steps in the same
// order; what was Raku's own (its resolver, its kept-files store, its link message, the tab it answers) is passed in.
// No DOM: tested in Node (test/answers.test.mjs).
//
//   createAnswers({ given, post, begin, files, resolver, showLink, limits, gets, gate, seen, pieces, links })
//     given     the record handed to the renderer: { uri, did, value } (uri: the address it was sent with)
//     post      (payload, transfer) → sends { action: DOWN, payload } to the renderer's frame
//     begin     () → alive(): called as each request arrives; alive() says whether answers may still go out (Raku: the
//               same load of the same tab, with its frame). Default: always.
//     files     { get(pds, did, cid, budget) → ArrayBuffer | null }: the host's file store (budget: { left }, spent by it)
//     resolver  { account(did) → { pds }, plcAudit(did) → PLC audit log, checkedHandle(did) → handle | null }
//     showLink  ({ url, label }) → shows the viewer the link and opens it only if they say so (the host's own message)
//     limits    HOST_LIMITS by default
//     gets, gate, seen, pieces, links: the allowances, made here unless the host shares its own (Raku shares gets, gate
//               and seen with the requests it answers itself)
//   → { picture(req), piece(req), link(req), gets, gate, seen, pieces, links }
//
// picture: one blob listed in a record already handed to the renderer in this load, fetched from that record's account's
//   own server, a PNG, JPEG, WebP or GIF (by its bytes) of at most limits.pictureMaxBytes; answered { gotPicture, from,
//   type, bytes } or { gotPicture, from, error } with error one of not-allowed, too-many, too-big, not-a-picture,
//   not-found. It counts against the same allowance as a record read (gets).
// piece: one media file the record lists in its muxl section (index.json, the header, an init, a one-second piece),
//   fetched from that record's account's own server through the host's file store, at most limits.pieceMaxBytes, and the
//   very file the record names (its CID checked); answered { gotPiece, from, bytes } (handed over, not copied) or
//   { gotPiece, from, error } with error one of not-allowed, too-big, too-many, changed, not-found. The bytes count
//   against the allowance per load (limits.pieceLoadBytes). A one-second piece is then followed by
//   { pieceSigned, from, signed }: its S2PA signature (s2pa.js).
// link: one of the https links the record lists (its `links`), exactly as written there, handed to showLink (a tile can't
//   open pages itself: the loader's containment). At most limits.linkMax per load; anything else is ignored.

import { DOWN, HOST_LIMITS, PICTURE_TYPES, sniffPicture, pictureSource, pieceSource, linkAllowed,
  createGetBudget, createOpenGate, createPieceBudget } from './protocol.js';
import { NetError } from './net.js';
import { rawCid } from './pinned.js';
import { readSignature, whoSigned } from './s2pa.js';

export function createAnswers({ given, post, begin = () => () => true, files, resolver, showLink = () => {}, limits = HOST_LIMITS,
  gets = createGetBudget({ max: limits.getMax }), gate = createOpenGate({ gapMs: limits.gapMs }),
  seen = new Map([[given.uri, { did: given.did, value: given.value }]]),
  pieces = createPieceBudget({ bytes: limits.pieceLoadBytes }), links = createGetBudget({ max: limits.linkMax }) }) {

  async function picture(req) {
    const alive = begin();
    const send = (payload) => { if (alive()) post({ gotPicture: req.cid, from: req.from, ...payload }); };
    const source = pictureSource(req, seen);
    if (!source) return send({ error: 'not-allowed' });
    if (!gets.take()) return send({ error: 'too-many' });
    try {
      const { pds } = await resolver.account(source.did);
      const buf = await files.get(pds, source.did, req.cid, { left: limits.pictureMaxBytes });
      if (!buf) return send({ error: 'not-found' });
      if (buf.byteLength > limits.pictureMaxBytes) return send({ error: 'too-big' });
      const type = sniffPicture(new Uint8Array(buf));
      if (!PICTURE_TYPES.includes(type)) return send({ error: 'not-a-picture' });
      send({ type, bytes: buf });
    } catch (err) {
      send({ error: err instanceof NetError && err.code === 'too-large' ? 'too-big' : 'not-found' });
    }
  }

  async function piece(req) {
    const alive = begin();
    const send = (payload, transfer) => { if (alive()) post({ gotPiece: req.cid, from: req.from, ...payload }, transfer); };
    const source = pieceSource(req, given);
    if (!source) return send({ error: 'not-allowed' });
    if (source.size > limits.pieceMaxBytes) return send({ error: 'too-big' });
    if (!pieces.take(source.size)) return send({ error: 'too-many' });
    try {
      const { pds } = await resolver.account(source.did);
      if (!alive()) return;
      const buf = await files.get(pds, source.did, req.cid, { left: Math.min(limits.pieceMaxBytes, pieces.budget.left) });
      if (!buf) return send({ error: 'not-found' });
      pieces.budget.left -= buf.byteLength;
      if ((await rawCid(new Uint8Array(buf))) !== req.cid) return send({ error: 'changed' });
      // A one-second piece's signature (S2PA, claude/s2pa-video-plan.md): read from the piece before it's handed over
      // (a few milliseconds), then the signer's PLC history looked up after, in its own message, so a slow
      // plc.directory never holds a piece back.
      const sig = source.segment ? await readSignature(new Uint8Array(buf)) : null;
      send({ bytes: buf }, [buf]);
      if (sig) {
        const signed = await whoSigned(sig, given.value?.createdAt, { audit: resolver.plcAudit, handle: resolver.checkedHandle });
        if (alive()) post({ pieceSigned: req.cid, from: req.from, signed });
      }
    } catch (err) {
      send({ error: err instanceof NetError && err.code === 'too-large' ? 'too-big' : 'not-found' });
    }
  }

  function link(req) {
    const ok = linkAllowed(req, given);
    if (!ok || !links.take() || !gate.take()) return;
    showLink({ url: ok.url, label: ok.label });
  }

  return { picture, piece, link, gets, gate, seen, pieces, links };
}
