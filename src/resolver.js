// Account lookups for a page hosting Clips that isn't Raku (claude/renderer-host-module-plan.md, step 2): handle → DID,
// DID → its document (handle, account server), a record from its account's own server, the checked handle, and a
// did:plc's history (for S2PA signatures). Ported from Raku's src/resolve.js (Dec 1 2026), the same lookups with the
// same checks; Raku keeps its own, which does more (tiles, lists). Every lookup goes through net.js (https, public hosts,
// time and size limits). Answers are kept 5 minutes; failures aren't kept.

import { fetchJson, NetError } from './net.js';

export const DID_PLC = /^did:plc:[a-z2-7]{24}$/;
export const DID_WEB = /^did:web:[a-z0-9.-]+(%3[Aa][0-9]+)?$/i;
export const LOOKUPS = Object.freeze({
  plcDirectory: 'https://plc.directory',
  handleResolver: 'https://public.api.bsky.app',   // as Raku's HANDLE_RESOLVER
  lookupMs: 10000, docBytes: 256 * 1024, auditBytes: 1024 * 1024, recordBytes: 2 * 1024 * 1024, keepMs: 5 * 60 * 1000,
});

export function createResolver({ fetchImpl = globalThis.fetch, now = () => Date.now(), lookups = LOOKUPS } = {}) {
  const kept = new Map();   // key -> { at, value }
  const pending = new Map();
  function remember(key, make) {
    const k = kept.get(key);
    if (k && now() - k.at < lookups.keepMs) return Promise.resolve(k.value);
    if (pending.has(key)) return pending.get(key);
    const p = make().then((value) => { kept.set(key, { at: now(), value }); return value; })
      .finally(() => pending.delete(key));
    pending.set(key, p);
    return p;
  }
  const opts = (maxBytes = lookups.docBytes) => ({ timeoutMs: lookups.lookupMs, maxBytes, fetchImpl });

  function didDocumentUrl(did) {
    if (DID_PLC.test(did)) return `${lookups.plcDirectory}/${did}`;
    if (DID_WEB.test(did)) return `https://${did.slice(8).replace(/%3a/i, ':')}/.well-known/did.json`;
    throw new NetError('bad-did', `Can't look up ${did}.`);
  }

  /** handle → DID */
  function resolveHandle(handle) {
    return remember(`h:${handle}`, async () => {
      const r = await fetchJson(`${lookups.handleResolver}/xrpc/com.atproto.identity.resolveHandle?handle=${encodeURIComponent(handle)}`, opts());
      const did = r.json?.did;
      if (!r.ok || typeof did !== 'string' || !(DID_PLC.test(did) || DID_WEB.test(did))) throw new NetError('no-handle', `Couldn't find the account @${handle}.`);
      return did;
    });
  }

  /** DID → { did, handle (unchecked), pds } */
  function account(did) {
    return remember(`d:${did}`, async () => {
      const r = await fetchJson(didDocumentUrl(did), opts());
      const doc = r.json;
      if (!r.ok || !doc || doc.id !== did) throw new NetError('no-account', `Couldn't look up the account ${did}.`);
      const handle = (doc.alsoKnownAs || []).find((x) => typeof x === 'string' && x.startsWith('at://'))?.slice(5) || null;
      const svc = (doc.service || []).find((s) => s && (s.id === '#atproto_pds' || s.id === `${did}#atproto_pds`));
      const pds = typeof svc?.serviceEndpoint === 'string' ? svc.serviceEndpoint.replace(/\/+$/, '') : null;
      if (!pds) throw new NetError('no-pds', `The account ${did} names no server.`);
      return { did, handle, pds };
    });
  }

  /** A did:plc's history (plc.directory's audit log, oldest first), for S2PA signatures. Kept 5 minutes. */
  function plcAudit(did) {
    if (!DID_PLC.test(did)) return Promise.reject(new NetError('bad-did', `${did} has no PLC history.`));
    return remember(`a:${did}`, async () => {
      const r = await fetchJson(`${lookups.plcDirectory}/${did}/log/audit`, opts(lookups.auditBytes));
      if (!r.ok || !Array.isArray(r.json)) throw new NetError('no-account', `Couldn't read the history of ${did}.`);
      return r.json;
    });
  }

  /** The handle shown for an account: only when it points back to the same DID. */
  async function checkedHandle(did) {
    try {
      const a = await account(did);
      if (!a.handle) return null;
      const back = await resolveHandle(a.handle);
      return back === did ? a.handle : null;
    } catch {
      return null;
    }
  }

  /** at:// actor (DID or handle) → DID */
  async function didFor(actor) {
    return actor.startsWith('did:') ? actor : resolveHandle(actor);
  }

  /** Any record, from its account's own server. → { uri, cid, value } ; NetError 'not-found' when there's none. */
  async function record(did, collection, rkey) {
    const { pds } = await account(did);
    const url = `${pds}/xrpc/com.atproto.repo.getRecord?repo=${encodeURIComponent(did)}&collection=${encodeURIComponent(collection)}&rkey=${encodeURIComponent(rkey)}`;
    const r = await fetchJson(url, { timeoutMs: lookups.lookupMs, maxBytes: lookups.recordBytes, fetchImpl });
    if (r.status === 400 || r.status === 404) throw new NetError('not-found', "There's no record at that address (it may have been deleted).");
    if (!r.ok || !r.json?.value || typeof r.json.value !== 'object') throw new NetError('upstream', "The record's account server didn't answer properly.");
    return r.json;
  }

  return { resolveHandle, account, checkedHandle, didFor, record, plcAudit, didDocumentUrl };
}
