// A video played by Clips on a page that isn't Raku (claude/renderer-host-module-plan.md, step 2): the blog first, later
// the Station and a video library. Give it an element, a video record's address and the page's one tile loader; it
// looks up the record, loads Clips at its pinned version (every file checked), hands it the record and answers its
// requests (session.js, answers.js: each piece checked against its CID, its S2PA signature checked, links only from the
// record and only after asking). Under the video, the page's own line (RH12):
//   ✓ Record played here via Clips, an embedded web tile. Open the record in Raku ↗
// and, when Clips asks to open one of the record's links, a plain box (RH8, RH12):
//   This video asks to open a link from its record: <label>   <the address>   [Open] [Cancel]
//
// Usage:
//   import { TileMothership, Tile } from '@dasl/tile-loader';
//   const mothership = new TileMothership({ loadDomain }); mothership.init();
//   addClipsLoader(mothership, { Tile, resolver });          // before any other loader: the pinned one must go first
//   mothership.addLoader(…the page's general tile loader…);
//   mountClipsPlayer(el, { uri: 'at://…/cafe.thunderbird.video.track/…', mothership, resolver, files, hostName: 'thunderbird.cafe' });
// resolver: createResolver() (resolver.js); files: createFileStore() (files.js); both shared by every video on the page.

import { DOWN, recordPayload } from './protocol.js';
import { createPinnedLoader, TileChanged } from './pinned.js';
import { CLIPS, VIDEO_KIND } from './clips.js';
import { createClipsSession } from './session.js';

export const RAKU = 'https://raku.lexicographer.space/';
export const PLAYER_WORDS = Object.freeze({
  caption: 'Record played here via Clips, an embedded web tile.',
  openInRaku: 'Open the record in Raku ↗',
  linkAsk: 'This video asks to open a link from its record',
  open: 'Open',
  cancel: 'Cancel',
  loading: 'Loading the video…',
  stillLoading: 'Still loading…',
  notVideo: "This address isn't a video record.",
  notFound: "Couldn't find this video.",
  changed: "The video player (Clips) has changed since this page was set up to use it, so it doesn't run here.",
  noPlayer: "Couldn't load the video player (Clips).",
  again: 'Try again',
});
export const PLAYER_TIMES = Object.freeze({ handleMs: 1500, still: 4000 });

/** Raku's page for an address (as Clips' own "Open in Raku" links). */
export const rakuLink = (uri, raku = RAKU) => `${raku}#t=${encodeURIComponent(uri)}&a=0`;

/** The words of the link box: "…from its record: <label>", or without the label when the record gives none. */
export const linkAskText = (label, words = PLAYER_WORDS) => (label ? `${words.linkAsk}: ${label}` : `${words.linkAsk}.`);

/** at://<actor>/<collection>/<rkey> → { actor, collection, rkey }, or null. */
export function parseRecordUri(uri) {
  const m = /^at:\/\/([^/\s]+)\/([a-zA-Z0-9.-]+)\/([A-Za-z0-9._:~-]{1,512})$/.exec(typeof uri === 'string' ? uri.trim() : '');
  return m ? { actor: m[1], collection: m[2], rkey: m[3] } : null;
}

/** Puts the pinned loader for Clips on the page's tile loader. Add it before any other loader. */
export function addClipsLoader(mothership, { Tile, resolver, pin = CLIPS, fetchImpl } = {}) {
  mothership.addLoader(createPinnedLoader({ Tile, pins: [pin], resolver, ...(fetchImpl ? { fetchImpl } : {}) }));
}

const STYLE_ID = 'renderer-host-style';
const CSS = `
.rh-player { margin: 0 0 1.5em; }
.rh-stage { position: relative; width: 100%; aspect-ratio: 16 / 9; background: #111; border-radius: 8px; overflow: hidden; }
.rh-stage iframe { position: absolute; inset: 0; width: 100%; height: 100%; border: 0; display: block; }
.rh-status { position: absolute; inset: 0; z-index: 1; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 10px;
  background: #111; color: #aaa; font: 0.9rem/1.4 system-ui, sans-serif; text-align: center; padding: 1em; }
.rh-status[hidden] { display: none; }
.rh-status button, .rh-linkbox button { font: inherit; font-size: 0.85rem; padding: 5px 14px; border: 1px solid #555; border-radius: 999px; background: #222; color: #ddd; cursor: pointer; }
.rh-caption { margin: 0.5em 0 0; font-size: 0.85rem; color: #666; }
.rh-caption[hidden] { display: none; }
.rh-linkbox-back { position: fixed; inset: 0; z-index: 1000; background: rgba(0, 0, 0, 0.45); display: flex; align-items: center; justify-content: center; padding: 1em; }
.rh-linkbox { max-width: 32em; width: 100%; background: #fff; color: #222; border-radius: 10px; padding: 1.1em 1.2em; box-shadow: 0 8px 30px rgba(0, 0, 0, 0.3); font: 0.95rem/1.45 system-ui, sans-serif; }
.rh-linkbox p { margin: 0 0 0.6em; }
.rh-linkbox .rh-url { font-family: ui-monospace, monospace; font-size: 0.85rem; word-break: break-all; color: #444; }
.rh-linkbox .rh-buttons { display: flex; gap: 0.6em; justify-content: flex-end; margin-top: 0.8em; }
.rh-linkbox .rh-open { background: #1d4ed8; border-color: #1d4ed8; color: #fff; }
`;
function addStyle(doc) {
  if (doc.getElementById(STYLE_ID)) return;
  const s = doc.createElement('style');
  s.id = STYLE_ID;
  s.textContent = CSS;
  doc.head.appendChild(s);
}
function el(doc, tag, attrs = {}, ...kids) {
  const e = doc.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'text') e.textContent = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else e.setAttribute(k, v);
  }
  for (const k of kids) if (k) e.append(k);
  return e;
}

/** The plain link box (RH8): shows { url, label }, opens the url in a new tab only on Open. One at a time. */
export function createLinkBox({ doc = globalThis.document, words = PLAYER_WORDS, open = (url) => globalThis.open(url, '_blank', 'noopener,noreferrer') } = {}) {
  let back = null;
  function close() { if (back) { back.remove(); back = null; doc.removeEventListener('keydown', onKey, true); } }
  function onKey(e) { if (e.key === 'Escape') { e.preventDefault(); close(); } }
  function show({ url, label }) {
    addStyle(doc);
    close();
    const cancel = el(doc, 'button', { type: 'button', class: 'rh-cancel', text: words.cancel, onclick: close });
    const go = el(doc, 'button', { type: 'button', class: 'rh-open', text: words.open, onclick: () => { close(); open(url); } });
    const box = el(doc, 'div', { class: 'rh-linkbox', role: 'dialog', 'aria-modal': 'true', 'aria-label': words.linkAsk },
      el(doc, 'p', { class: 'rh-ask', text: linkAskText(label, words) }),
      el(doc, 'p', { class: 'rh-url', text: url }),
      el(doc, 'div', { class: 'rh-buttons' }, cancel, go));
    back = el(doc, 'div', { class: 'rh-linkbox-back', onclick: (e) => { if (e.target === back) close(); } }, box);
    doc.body.appendChild(back);
    doc.addEventListener('keydown', onKey, true);
    cancel.focus();
  }
  return { show, close, get open() { return !!back; } };
}

/**
 * Plays one video record in `host` (an element). → { start, stop }. Options: uri (at://…/cafe.thunderbird.video.track/…),
 * mothership (the page's tile loader, with addClipsLoader's loader on it), resolver, files, hostName (the page's own name,
 * e.g. "thunderbird.cafe": Clips says "checked by thunderbird.cafe"; RH13, RH14), height (the frame's starting
 * height; the stage is 16:9 by its CSS), linkBox (default: one plain box for the page), raku (Raku's address), pin.
 */
export function mountClipsPlayer(host, { uri, mothership, resolver, files, hostName = null, linkBox = null, raku = RAKU, pin = CLIPS, height = 540,
  words = PLAYER_WORDS, times = PLAYER_TIMES, win = globalThis, autostart = true } = {}) {
  const doc = host.ownerDocument;
  addStyle(doc);
  const box = linkBox || (win.__rendererHostLinkBox ||= createLinkBox({ doc, words }));
  const status = el(doc, 'div', { class: 'rh-status', role: 'status' });
  const stage = el(doc, 'div', { class: 'rh-stage' }, status);
  const caption = el(doc, 'p', { class: 'rh-caption' }, `✓ ${words.caption} `, el(doc, 'a', { href: rakuLink(uri, raku), target: '_blank', rel: 'noopener noreferrer', text: words.openInRaku }));
  caption.hidden = true;
  const wrap = el(doc, 'div', { class: 'rh-player' }, stage, caption);
  host.replaceChildren(wrap);

  let attempt = 0, frame = null, session = null, timers = [];
  const say = (text, again = false) => {
    status.hidden = !text;
    status.replaceChildren(...(text ? [el(doc, 'span', { text })] : []), ...(again ? [el(doc, 'button', { type: 'button', text: words.again, onclick: () => start() })] : []));
  };
  const settle = (text, again = false) => { timers.forEach(clearTimeout); timers = []; say(text, again); };
  function onMessage(e) { if (frame && session && e.source === frame.contentWindow) session.receive(e.data); }
  win.addEventListener('message', onMessage);

  function stop() {
    attempt += 1;
    timers.forEach(clearTimeout); timers = [];
    if (session) { session.stop(); session = null; }
    if (frame) { frame.remove(); frame = null; }
    caption.hidden = true;
  }

  async function start() {
    stop();
    const mine = attempt;
    const alive = () => mine === attempt;
    say(words.loading);
    timers.push(setTimeout(() => { if (alive() && !frame) say(words.stillLoading); }, times.still));
    const target = parseRecordUri(uri);
    if (!target || target.collection !== VIDEO_KIND) { settle(words.notVideo); return; }
    let did, rec;
    try {
      did = await resolver.didFor(target.actor);
      rec = await resolver.record(did, target.collection, target.rkey);
    } catch {
      if (alive()) settle(words.notFound, true);
      return;
    }
    if (!alive()) return;
    const handleSoon = Promise.race([resolver.checkedHandle(did).catch(() => null), new Promise((r) => setTimeout(() => r(null), times.handleMs))]);
    let tile = null, error = null;
    try { tile = await mothership.loadTile(pin.uri); } catch (err) { error = err; }
    if (!alive()) return;
    if (!tile) { settle(error instanceof TileChanged ? words.changed : words.noPlayer, !(error instanceof TileChanged)); return; }
    const given = { uri: `at://${did}/${target.collection}/${target.rkey}`, did, value: rec.value };
    const f = tile.renderContent(height);
    f.removeAttribute('style');
    f.title = typeof rec.value.title === 'string' ? rec.value.title.slice(0, 120) : 'Video';
    f.setAttribute('allow', '');
    f.setAttribute('referrerpolicy', 'no-referrer');
    session = createClipsSession({ given, files, resolver, showLink: (l) => box.show(l),
      payload: async () => recordPayload({ did, collection: target.collection, rkey: target.rkey, cid: rec.cid, value: rec.value, handle: await handleSoon, host: hostName }),
      post: (payload, transfer) => { if (f.contentWindow) f.contentWindow.postMessage({ action: DOWN, payload }, '*', transfer || []); } });
    frame = f;
    stage.appendChild(f);
    settle('');
    caption.hidden = false;
  }

  if (autostart) start();
  return { start, stop, destroy() { stop(); win.removeEventListener('message', onMessage); } };
}
