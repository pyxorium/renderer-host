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
- **`s2pa.js`, `s2pa-check.js`**: signed videos ([S2PA](https://dasl.ing/s2pa.html)). After a one-second piece is handed
  over, its signature is checked (ES256K with [`@noble/curves`](https://github.com/paulmillr/noble-curves)), and the
  signer's key must have been listed in its DID document when the record was made (its PLC history). The answer goes in
  a second message (`{ pieceSigned }`), so a slow plc.directory never holds a piece back.
- **`net.js`**: careful fetching from strangers' servers: https only, public hosts only, no cookies or referrer, a time
  and a size limit on every request.

Nothing here draws on the page or writes to any account. A page passes in its own pieces: the tile loader, account
lookups (`account`, `checkedHandle`, `plcAudit`), a file store, the frame to post to, and how it shows a link.

## Using it

From another project's `package.json`, pinned by tag:

```json
"dependencies": {
  "renderer-host": "github:pyxorium/renderer-host#v0.1.0"
}
```

```js
import { createPinnedLoader, createAnswers, CLIPS, readPieceRequest, readPictureRequest, readLinkRequest } from 'renderer-host';
```

## Tests

```
npm test
```

Node 22 or later. The S2PA tests use one real signed second of "Doodle-Oop" (NOLA Central All-Stars, Central Jazz 2018)
and thunderbirdwine.bsky.social's PLC history as of Nov 30 2026 (`test/fixtures/s2pa/`).

## Versions

- **0.1.0** (Dec 2026): moved out of Raku: pinned loading, the picture, piece and link answers, S2PA signatures, careful
  fetching; Clips pinned at `3n3l3vhqeqs2f`.
