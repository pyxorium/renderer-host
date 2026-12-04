# renderer-host

What a web page needs to host a **renderer tile**: a web tile that shows one kind of atproto record, handed the record
by the page it runs in, and asking that page for the record's files. The first renderer it serves is **Clips**, the MUXL
video renderer from [pyxorium/renderer-tiles](https://github.com/pyxorium/renderer-tiles) (`video/tile/`).

It was pulled out of [Raku](https://github.com/pyxorium/raku) (a browser for the web tile layer) so that other pages can
play the same videos with the same checks: the thunderbird.cafe blog first, later the Station and a video library.

## What's in it

- **`pinned.js`**: loads a renderer's tile only at the exact version the page pinned (its record's address and CID), and
  checks every file against its content address before the tile gets it. The page brings its own tile loader
  (`@dasl/tile-loader`'s `Tile` class is passed in), so a page keeps one loader for all its tiles.
- **`clips.js`**: Clips' pin (`CLIPS`: address and record CID). A tag of this package means "this host code, tested with
  this version of Clips"; a page can pass its own pin instead (a stand-in Clips in tests).
- **`protocol.js`**: the messages (the tiles spec's data protocol, [tp-data](https://dasl.ing/tp-data.html)) and the rules
  for each request a renderer may make: a picture a record it was handed lists, one of a video record's MUXL pieces, one
  of the record's own https links. The limits a page keeps (`HOST_LIMITS`).
- **`answers.js`**: the answers to those requests (`createAnswers`). Each piece is fetched from the record's own account
  server and checked against its CID before it's handed over; a picture must be a PNG, JPEG, WebP or GIF by its bytes;
  a link is only shown to the viewer, never opened by the tile, and only if the record lists it.
- **`other-source.js`** (0.3.0, a lab option, off by default): another server holding copies of a video's pieces.
  `createAnswers({ …, other: { base: 'https://…' } })` asks `${base}/pieces/<cid>` first for each piece and the record's
  own server as fallback: at once when the other server hasn't got it or fails, after 1.5 s without an answer started
  (both then race; the first copy that passes its CID check is handed on), and when its copy fails the CID check. Every
  piece is still checked against the record's CID, wherever it came from. A line per piece goes to the console (second,
  track, source, time, the check; when and why the record's server was asked), and a summary once every one-second
  piece has been answered (`pieceLog().summary()`). Without `other`, nothing changes. (Round A of mixed sources.)
- **Where each piece came from** (0.4.0, Round B of mixed sources): every `{ gotPiece, bytes }` answer carries
  `source: { name, kind }`: kind `pds` with the record's account's checked handle ("pyxorium.com's PDS"; the server's
  host name when the handle doesn't check or takes longer than `nameMs`, 1.5 s; looked up once per account, so every
  piece of a video carries the same name), or kind `other` with the other source's host name ("muxl-pieces-lab.fly.dev";
  `other.name` to give another). Clips draws its source line from it when a video's pieces came from more than one
  place, and lists each source in Credits. Errors carry none.
- **`s2pa.js`, `s2pa-check.js`**: signed videos ([S2PA](https://dasl.ing/s2pa.html)). After a one-second piece is handed
  over, its signature is checked (ES256K with [`@noble/curves`](https://github.com/paulmillr/noble-curves)), and the
  signer's key must have been listed in its DID document when the record was made (its PLC history). The answer goes in
  a second message (`{ pieceSigned }`), so a slow plc.directory never holds a piece back.
- **`player.js`** (0.2.0): a whole video player for a page that isn't Raku: `mountClipsPlayer(element, { uri, mothership,
  resolver, files })` looks up the record, loads Clips at its pinned version through the page's tile loader
  (`addClipsLoader` puts the pinned loader on it, before any other), hands Clips the record and answers its requests
  (`session.js`). Under the video: "✓ Record played here via Clips, an embedded web tile. Open the record in Raku ↗". A
  link from Credits opens a plain box first: "This video asks to open a link from its record: …", the address, Open and
  Cancel (`createLinkBox`).
- **`resolver.js`, `files.js`** (0.2.0): account lookups (handle, DID document, a record, the checked handle, a
  did:plc's history) and a kept-files store, for pages without their own (Raku has its own).
- **`net.js`**: careful fetching from strangers' servers: https only, public hosts only, no cookies or referrer, a time
  and a size limit on every request.

Nothing here draws on the page or writes to any account. A page passes in its own pieces: the tile loader, account
lookups (`account`, `checkedHandle`, `plcAudit`), a file store, the frame to post to, and how it shows a link.

## Using it

From another project's `package.json`, pinned by tag:

```json
"dependencies": {
  "renderer-host": "github:pyxorium/renderer-host#v0.4.0"
}
```

```js
import { TileMothership, Tile } from '@dasl/tile-loader';
import { addClipsLoader, mountClipsPlayer, createResolver, createFileStore } from 'renderer-host';

const mothership = new TileMothership({ loadDomain: 'load.tiles.lexicographer.space' });
mothership.init();
const resolver = createResolver();
addClipsLoader(mothership, { Tile, resolver });   // first: the pinned loader
// mothership.addLoader(…the page's other tile loader…);
mountClipsPlayer(document.getElementById('video'), { uri: 'at://…/cafe.thunderbird.video.track/…', mothership, resolver, files: createFileStore() });
```

A page's security policy needs `connect-src https:` (the record's account server, plc.directory) and frames from the
tile loading server.

## Tests

```
npm test
```

`test/browser/check_player.py`: the player on a plain page through a replica of the tile loading server and the real
Clips (its usage is at the top of the file).

Node 22 or later. The S2PA tests use one real signed second of "Doodle-Oop" (NOLA Central All-Stars, Central Jazz 2018)
and thunderbirdwine.bsky.social's PLC history as of Nov 30 2026 (`test/fixtures/s2pa/`).

## Versions

- **0.4.0** (Dec 2026): each piece answer names its source (`source: { name, kind }`; `sourceName`), for Clips' source
  line and Credits' Sources box (Round B of mixed sources); Clips pinned at `3n3ua655ynj2x` (the version that draws
  them; `3n3mocoaxjf2m` kept). Raku moves to 0.4.0; the blog stays on 0.2.0 (its player has no other source, so its
  pieces never mix).
- **0.3.0** (Dec 2026): the other source for a video's pieces (`other-source.js`, `createAnswers`' `other`), off by
  default, with its console log; for Raku's lab setting (Round A of mixed sources). Clips' pin unchanged
  (`3n3mocoaxjf2m`). The blog stays on 0.2.0.

- **0.2.0** (Dec 2026): the player for pages that aren't Raku (`player.js`, `session.js`), the caption line and the
  plain link box, `resolver.js`, `files.js`; a page may give its own name (`hostName`, sent as `host: { name }`), which
  Clips uses where it says who checked or fetched; Clips pinned at `3n3mocoaxjf2m` (the version that reads that name).
  Raku moved to 0.2.0 on Dec 3.
- **0.1.0** (Dec 2026): moved out of Raku: pinned loading, the picture, piece and link answers, S2PA signatures, careful
  fetching; Clips pinned at `3n3l3vhqeqs2f`.
