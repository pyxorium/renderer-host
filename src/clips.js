// Clips, the video renderer (pyxorium/renderer-tiles, video/tile/), pinned: the exact version every host loads unless it
// passes its own (claude/renderer-host-module-plan.md, RH7). A Clips version and the host code it needs go together
// (Nov 30: the version that shows S2PA signatures needs { pieceSigned }), so a tag of renderer-host means "this host
// code, tested with this Clips". Republishing Clips (node scripts/publish.mjs --video in C:\thunderbird-cafe\renderer-tiles
// prints the two values) means a new pin here, a new tag, and each host moving to it.
// Keep the earlier Clips records: posts name them (3n3hqsmajta2h, 3n3fk6nz7yw2i).

/** The kind of record Clips plays (pyxorium/video-tracks' lexicon). */
export const VIDEO_KIND = 'cafe.thunderbird.video.track';

export const CLIPS = Object.freeze({ name: 'Clips', uri: 'at://did:plc:6vxjigxrqizmbo56gojxico3/ing.dasl.masl/3n3l3vhqeqs2f',
  cid: 'bafyreicdtfizvgevhyxu5useduhmq5qe24r47izxdkysxdlwvrzp6gxjzq' });   // published Nov 30 2026, with S2PA signatures shown
