// S2PA check for one signed MUXL piece (a canonical .m4s second), written for Raku (claude/s2pa-tools/s2pa-check.js, as checked in
// Step 0 against c2pa-rs; used by s2pa.js). Moved out of Raku's src/s2pa-check.js on Dec 1 2026, unchanged.
// No dependencies of its own: the caller passes `verifyEs256k(sig64, msgHash32, pubkey65) -> bool`
// (in Raku: @noble/curves' secp256k1.verify with prehash off and lowS on) and `sha256(bytes) -> Promise<Uint8Array>`
// (WebCrypto in the browser). Checked against muxl.wasm's `verify` (c2pa-rs) in the chat, Nov 29 2026.
//
// What it checks, in order (any failure gives { ok: false, reason }):
//  1. The piece starts with a C2PA uuid box holding a JUMBF manifest store; the last manifest is the active one.
//  2. The claim (c2pa.claim.v2) lists its assertions by hash; each listed assertion box is present and its
//     sha-256 (the superbox without its 8-byte header) matches.
//  3. A listed c2pa.hash.bmff.v3 assertion's hash matches the piece: sha-256 over, for every top-level box
//     except the C2PA uuid box (and ftyp / mfra), its 8-byte big-endian offset followed by the box's bytes.
//  4. The COSE_Sign1 signature (alg ES256K, -47) over the claim verifies with the certificate's public key.
// It reports the certificate's commonName (the signer's DID) and the public key; matching that key to the
// DID's PLC history is a separate step (didKeyFromPubkey + the caller's history check).

const C2PA_UUID = 'd8fec3d61b0e483c92975828877ec481';
const SECP256K1_N_HALF = 0x7fffffffffffffffffffffffffffffff5d576e7357a4501ddfe92f46681b20a0n;

export async function checkS2paPiece(bytes, { sha256, verifyEs256k }) {
  try {
    const top = topBoxes(bytes);
    if (!top.length || top[0].type !== 'uuid' || hex(bytes.subarray(top[0].start + 8, top[0].start + 24)) !== C2PA_UUID) {
      return { ok: false, reason: 'unsigned' };
    }
    const c2 = top[0];
    let p = c2.start + 24 + 4; // uuid + version/flags
    const z = bytes.indexOf(0, p);
    const purpose = text(bytes.subarray(p, z));
    p = z + 1;
    if (purpose === 'manifest') p += 8; else return { ok: false, reason: 'not a manifest store' };
    const store = readJumbf(bytes, p, c2.start + c2.size);
    if (store.length !== 1 || store[0].label !== 'c2pa') return { ok: false, reason: 'no manifest store' };
    const manifests = store[0].children.filter((c) => c.kind === 'jumb' && c.typeTag === 'c2ma');
    if (!manifests.length) return { ok: false, reason: 'no manifest' };
    const m = manifests[manifests.length - 1];
    const assertionsBox = m.children.find((c) => c.label === 'c2pa.assertions');
    const claimBox = m.children.find((c) => c.label === 'c2pa.claim.v2');
    const sigBox = m.children.find((c) => c.label === 'c2pa.signature');
    if (!assertionsBox || !claimBox || !sigBox) return { ok: false, reason: 'manifest incomplete' };
    const claimContent = claimBox.children.find((c) => c.kind === 'cbor');
    const sigContent = sigBox.children.find((c) => c.kind === 'cbor');
    if (!claimContent || !sigContent) return { ok: false, reason: 'manifest incomplete' };
    const claimBytes = bytes.subarray(claimContent.dataStart, claimContent.end);
    const claim = decodeCbor(claimBytes);

    // 2. Assertions by hash.
    const listed = [...(claim.created_assertions || []), ...(claim.gathered_assertions || [])];
    if (!listed.length) return { ok: false, reason: 'no assertions listed' };
    const byLabel = new Map(assertionsBox.children.filter((c) => c.kind === 'jumb').map((c) => [c.label, c]));
    let bmff = null;
    for (const a of listed) {
      const label = String(a.url).split('/').pop();
      const box = byLabel.get(label);
      if (!box) return { ok: false, reason: `missing assertion ${label}` };
      const h = await sha256(bytes.subarray(box.start + 8, box.end));
      if (!equal(h, a.hash)) return { ok: false, reason: `assertion ${label} changed` };
      if (label === 'c2pa.hash.bmff.v3') bmff = box;
    }
    if (!bmff) return { ok: false, reason: 'no media hash' };

    // 3. The media hash.
    const bm = decodeCbor(bytes.subarray(bmff.children.find((c) => c.kind === 'cbor').dataStart, bmff.end));
    if (bm.alg && bm.alg !== 'sha256') return { ok: false, reason: `unsupported hash ${bm.alg}` };
    if ((claim.alg || 'sha256') !== 'sha256') return { ok: false, reason: `unsupported hash ${claim.alg}` };
    const ex = (bm.exclusions || []).map((e) => e.xpath).sort().join(',');
    if (ex !== '/ftyp,/mfra,/uuid') return { ok: false, reason: 'unexpected media hash exclusions' };
    const parts = [];
    for (const b of top) {
      const isC2pa = b.type === 'uuid' && hex(bytes.subarray(b.start + 8, b.start + 24)) === C2PA_UUID;
      if (isC2pa || b.type === 'ftyp' || b.type === 'mfra') continue;
      const off = new Uint8Array(8);
      new DataView(off.buffer).setBigUint64(0, BigInt(b.start));
      parts.push(off, bytes.subarray(b.start, b.start + b.size));
    }
    if (!equal(await sha256(concat(parts)), bm.hash)) return { ok: false, reason: 'media changed' };

    // 4. The signature.
    const cose = decodeCbor(bytes.subarray(sigContent.dataStart, sigContent.end));
    const arr = cose && cose.tag === 18 ? cose.value : cose;
    if (!Array.isArray(arr) || arr.length !== 4) return { ok: false, reason: 'bad signature box' };
    const [protectedBytes, , , signature] = arr;
    const prot = decodeCbor(protectedBytes);
    if (prot.get(1) !== -47) return { ok: false, reason: 'not ES256K' };
    let chain = prot.get(33);
    const certDer = Array.isArray(chain) ? chain[0] : chain;
    if (!(certDer instanceof Uint8Array)) return { ok: false, reason: 'no certificate' };
    const pubkey = spkiSecp256k1(certDer);
    const did = commonName(certDer);
    if (!pubkey || !did) return { ok: false, reason: 'certificate not understood' };
    if (!(signature instanceof Uint8Array) || signature.length !== 64) return { ok: false, reason: 'bad signature' };
    const s = BigInt('0x' + hex(signature.subarray(32)));
    if (s > SECP256K1_N_HALF) return { ok: false, reason: 'signature not low-S' };
    const sigStructure = encodeSigStructure(protectedBytes, claimBytes);
    const digest = await sha256(sigStructure);
    if (!verifyEs256k(signature, digest, pubkey)) return { ok: false, reason: 'signature does not match' };
    return { ok: true, did, pubkey, title: claim['dc:title'] || null };
  } catch (e) {
    return { ok: false, reason: `could not read: ${e.message}` };
  }
}

// did:key for a secp256k1 public key (65-byte uncompressed or 33-byte compressed), as in a PLC document.
export function didKeyFromPubkey(pub) {
  let c = pub;
  if (pub.length === 65) {
    c = new Uint8Array(33);
    c[0] = (pub[64] & 1) ? 3 : 2;
    c.set(pub.subarray(1, 33), 1);
  }
  return 'did:key:z' + base58(concat([Uint8Array.of(0xe7, 0x01), c]));
}

// Was this did:key listed in the DID's verificationMethods at time `at` (ISO string), by the PLC audit log?
// `audit` is the parsed array from https://plc.directory/<did>/log/audit (oldest first). Nullified ops are skipped.
export function keyListedAt(audit, didKey, at) {
  const t = Date.parse(at);
  let current = null;
  for (const e of audit) {
    if (e.nullified) continue;
    if (Date.parse(e.createdAt) > t) break;
    current = e.operation;
  }
  if (!current || current.type !== 'plc_operation') return null;
  const hit = Object.entries(current.verificationMethods || {}).find(([, k]) => k === didKey);
  return hit ? hit[0] : null; // the entry's name (e.g. 's2pa'), or null
}

// ---- boxes, JUMBF ----
function topBoxes(b) {
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const out = [];
  let off = 0;
  while (off + 8 <= b.length) {
    let size = dv.getUint32(off);
    const type = text(b.subarray(off + 4, off + 8));
    if (size === 1) size = Number(dv.getBigUint64(off + 8));
    if (size === 0) size = b.length - off;
    if (size < 8 || off + size > b.length) throw new Error('bad box');
    out.push({ start: off, size, type });
    off += size;
  }
  return out;
}
function readJumbf(b, off, end) {
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const out = [];
  while (off + 8 <= end) {
    const size = dv.getUint32(off);
    const type = text(b.subarray(off + 4, off + 8));
    if (size < 8 || off + size > end) throw new Error('bad jumbf');
    if (type === 'jumb') {
      const dsize = dv.getUint32(off + 8);
      if (text(b.subarray(off + 12, off + 16)) !== 'jumd') throw new Error('no jumd');
      const d = off + 16;
      const typeTag = text(b.subarray(d, d + 4));
      const toggles = b[d + 16];
      let label = '';
      if (toggles & 2) { const z = b.indexOf(0, d + 17); label = text(b.subarray(d + 17, z)); }
      out.push({ kind: 'jumb', start: off, end: off + size, label, typeTag, children: readJumbf(b, off + 8 + dsize, off + size) });
    } else {
      out.push({ kind: type, start: off, dataStart: off + 8, end: off + size });
    }
    off += size;
  }
  return out;
}

// ---- certificate (just enough DER) ----
const OID_SECP256K1 = [0x06, 0x05, 0x2b, 0x81, 0x04, 0x00, 0x0a];
const OID_CN = [0x06, 0x03, 0x55, 0x04, 0x03];
function find(b, pat, from = 0) {
  outer: for (let i = from; i <= b.length - pat.length; i++) {
    for (let j = 0; j < pat.length; j++) if (b[i + j] !== pat[j]) continue outer;
    return i;
  }
  return -1;
}
function spkiSecp256k1(der) {
  const i = find(der, OID_SECP256K1);
  if (i < 0) return null;
  const j = i + OID_SECP256K1.length;
  if (der[j] !== 0x03 || der[j + 1] !== 0x42 || der[j + 2] !== 0x00 || der[j + 3] !== 0x04) return null;
  return der.slice(j + 3, j + 3 + 65);
}
function commonName(der) {
  // the subject's CN: the last CN in the certificate's TBS (issuer comes first, subject after; S2PA makes them equal)
  let i = -1, last = null;
  while ((i = find(der, OID_CN, i + 1)) >= 0) {
    const t = i + OID_CN.length, len = der[t + 1];
    if (len < 0x80) last = text(der.subarray(t + 2, t + 2 + len));
  }
  return last;
}

// ---- CBOR (decode, with indefinite lengths; maps with integer keys become Map, others plain objects) ----
export function decodeCbor(b) {
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let i = 0;
  function len(ai) {
    if (ai < 24) return ai;
    if (ai === 24) return b[i++];
    if (ai === 25) { const v = dv.getUint16(i); i += 2; return v; }
    if (ai === 26) { const v = dv.getUint32(i); i += 4; return v; }
    if (ai === 27) { const v = Number(dv.getBigUint64(i)); i += 8; return v; }
    if (ai === 31) return -1;
    throw new Error('bad cbor');
  }
  function item() {
    const ib = b[i++], mt = ib >> 5, ai = ib & 31;
    if (mt === 7) {
      if (ai === 20) return false; if (ai === 21) return true; if (ai === 22 || ai === 23) return null;
      if (ai === 25) { i += 2; return NaN; } // half floats aren't used here
      if (ai === 26) { const v = dv.getFloat32(i); i += 4; return v; }
      if (ai === 27) { const v = dv.getFloat64(i); i += 8; return v; }
      if (ai === 31) return BREAK;
      throw new Error('bad cbor simple');
    }
    const n = len(ai);
    switch (mt) {
      case 0: return n;
      case 1: return -1 - n;
      case 2: case 3: {
        if (n < 0) { const parts = []; for (let x; (x = item()) !== BREAK;) parts.push(x); return mt === 2 ? concat(parts) : parts.join(''); }
        const v = b.subarray(i, i + n); i += n; return mt === 2 ? v : text(v);
      }
      case 4: { const a = []; if (n < 0) { for (let x; (x = item()) !== BREAK;) a.push(x); } else for (let k = 0; k < n; k++) a.push(item()); return a; }
      case 5: {
        const pairs = [];
        if (n < 0) { for (let k; (k = item()) !== BREAK;) pairs.push([k, item()]); } else for (let k = 0; k < n; k++) pairs.push([item(), item()]);
        if (pairs.some(([k]) => typeof k !== 'string')) return new Map(pairs);
        return Object.fromEntries(pairs);
      }
      case 6: return { tag: n, value: item() };
    }
  }
  return item();
}
const BREAK = Symbol('break');
function encodeSigStructure(protectedBytes, payload) {
  const head = (mt, n) => n < 24 ? [mt << 5 | n] : n < 256 ? [mt << 5 | 24, n] : n < 65536 ? [mt << 5 | 25, n >> 8, n & 255] : [mt << 5 | 26, n >>> 24, (n >> 16) & 255, (n >> 8) & 255, n & 255];
  const ctx = new TextEncoder().encode('Signature1');
  return concat([
    Uint8Array.of(0x84),
    Uint8Array.from(head(3, ctx.length)), ctx,
    Uint8Array.from(head(2, protectedBytes.length)), protectedBytes,
    Uint8Array.of(0x40),
    Uint8Array.from(head(2, payload.length)), payload,
  ]);
}

// ---- small helpers ----
function text(u) { return new TextDecoder('latin1').decode(u); }
function hex(u) { return Array.from(u, (x) => x.toString(16).padStart(2, '0')).join(''); }
function equal(a, b) { if (!a || !b || a.length !== b.length) return false; for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false; return true; }
function concat(parts) { const n = parts.reduce((s, p) => s + p.length, 0); const out = new Uint8Array(n); let o = 0; for (const p of parts) { out.set(p, o); o += p.length; } return out; }
const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
function base58(u) {
  let x = BigInt('0x' + (hex(u) || '0')), s = '';
  while (x > 0n) { s = B58[Number(x % 58n)] + s; x /= 58n; }
  for (const v of u) { if (v === 0) s = '1' + s; else break; }
  return s;
}
