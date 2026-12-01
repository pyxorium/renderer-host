// Signed videos (S2PA; claude/s2pa-video-plan.md, S8 to S11, S16, S19): after Raku hands a video renderer one of a
// record's pieces (its CID checked), it checks the piece's S2PA signature and says so in a second message, so a slow
// or unreachable plc.directory never holds a piece back:
//   { pieceSigned: "<cid>", from: "at://…", signed: { by, handle, key } }  or  { pieceSigned, from, signed: { error } }
// The check (s2pa-check.js, written for Raku, agreeing with c2pa-rs): the piece's C2PA box, its assertions' hashes, the
// media hash and the ES256K signature (@noble/curves) by the certificate's key; then the signer (the certificate's DID)
// must have listed that key in its DID document, under any name (S19), when the record was made (its createdAt),
// judged by the DID's PLC history (S11); a did:key signer is its own key. Errors: unsigned (no signature), broken (it
// doesn't check), not-listed (the key wasn't listed then), not-checked (the history couldn't be read: no mark).
// No DOM: tested in Node (test/s2pa.test.mjs). Moved out of Raku's src/s2pa.js on Dec 1 2026, unchanged.
import { secp256k1 } from '@noble/curves/secp256k1.js';
import { checkS2paPiece, didKeyFromPubkey, keyListedAt } from './s2pa-check.js';

const SIGNER = /^did:(plc:[a-z2-7]{24}|key:z[1-9A-HJ-NP-Za-km-z]{40,60}|web:[a-zA-Z0-9.%:-]{1,200})$/;

export async function sha256(bytes) {
  return new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', bytes));
}
export function verifyEs256k(sig, digest, pub) {
  try { return secp256k1.verify(sig, digest, pub, { prehash: false, lowS: true, format: 'compact' }); } catch { return false; }
}

/** The piece's own signature (no network): { ok: true, did, didKey } or { ok: false, error: 'unsigned' | 'broken' }. */
export async function readSignature(bytes) {
  const r = await checkS2paPiece(bytes, { sha256, verifyEs256k });
  if (!r.ok) return { ok: false, error: r.reason === 'unsigned' ? 'unsigned' : 'broken' };
  if (typeof r.did !== 'string' || !SIGNER.test(r.did)) return { ok: false, error: 'broken' };
  return { ok: true, did: r.did, didKey: didKeyFromPubkey(r.pubkey) };
}

/**
 * Was the signer's key its own then? sig: readSignature's good answer; createdAt: the record's (ISO); audit(did) → the
 * PLC audit log (array, oldest first); handle(did) → the signer's checked handle or null. → the `signed` field.
 */
export async function whoSigned(sig, createdAt, { audit, handle }) {
  if (!sig.ok) return { error: sig.error };
  if (typeof createdAt !== 'string' || !Number.isFinite(Date.parse(createdAt))) return { error: 'not-listed' };
  let key = null;
  if (sig.did.startsWith('did:key:')) {
    if (sig.did !== sig.didKey) return { error: 'not-listed' };
  } else if (sig.did.startsWith('did:plc:')) {
    let log;
    try { log = await audit(sig.did); } catch { return { error: 'not-checked' }; }
    if (!Array.isArray(log)) return { error: 'not-checked' };
    key = keyListedAt(log, sig.didKey, createdAt);
    if (!key) return { error: 'not-listed' };
  } else {
    return { error: 'not-listed' };   // did:web: its history isn't kept anywhere Raku can read
  }
  let name = null;
  try { name = await handle(sig.did); } catch { name = null; }
  return { by: sig.did, handle: name, key };
}
