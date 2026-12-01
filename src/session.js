// One video's talk with its Clips frame, for a page that isn't Raku (claude/renderer-host-module-plan.md, step 2): the
// record handed over on every "ready" (a reloaded tile asks again), and the picture, piece and link requests answered by
// createAnswers (answers.js), with every check Raku makes. Nothing else a renderer sends is answered here: no { open },
// { get } or { audio } (Clips asks for none of them). No DOM: tested in Node (test/session.test.mjs).
//
//   createClipsSession({ given, payload, post, files, resolver, showLink, limits })
//     given    { uri, did, value }: the record as handed over (uri: the address it was sent with)
//     payload  () → Promise<the record payload> (recordPayload's shape; the handle may come late)
//     post     (payload, transfer) → sends { action: DOWN, payload } to the frame
//   → { receive(data), stop(), answers }   receive: a message from the frame (its event's data)

import { READY, UP, HOST_LIMITS, readPictureRequest, readPieceRequest, readLinkRequest } from './protocol.js';
import { createAnswers } from './answers.js';

export function createClipsSession({ given, payload, post, files, resolver, showLink, limits = HOST_LIMITS }) {
  let live = true;
  const send = (p, transfer) => { if (live) post(p, transfer); };
  const answers = createAnswers({ given, post: send, begin: () => () => live, files, resolver, showLink, limits });

  async function receive(d) {
    if (!live || !d || typeof d !== 'object') return;
    if (d.action === READY) {
      const p = await payload();
      send(p);
      return;
    }
    if (d.action !== UP) return;
    const pic = readPictureRequest(d.payload, limits);
    if (pic) { await answers.picture(pic); return; }
    const piece = readPieceRequest(d.payload, limits);
    if (piece) { await answers.piece(piece); return; }
    const link = readLinkRequest(d.payload, limits);
    if (link) answers.link(link);
  }

  return { receive, stop() { live = false; }, answers };
}
