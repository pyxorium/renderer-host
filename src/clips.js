// Clips, the video renderer (pyxorium/renderer-tiles, video/tile/), pinned: the exact version every host loads unless it
// passes its own (claude/renderer-host-module-plan.md, RH7). A Clips version and the host code it needs go together
// (Nov 30: the version that shows S2PA signatures needs { pieceSigned }), so a tag of renderer-host means "this host
// code, tested with this Clips". Republishing Clips (node scripts/publish.mjs --video in C:\thunderbird-cafe\renderer-tiles
// prints the two values) means a new pin here, a new tag, and each host moving to it.
// Keep the earlier Clips records: posts, the blog and Raku name them (3n3mocoaxjf2m: renderer-host 0.2.0 and 0.3.0, the
// blog; 3n3l3vhqeqs2f: renderer-host 0.1.0 and Raku until it moves
// on, and the Doodle-Oop post; 3n3hqsmajta2h: the MUXL post's Clips alone; 3n3fk6nz7yw2i: the two concert posts).

/** The kind of record Clips plays (pyxorium/video-tracks' lexicon). */
export const VIDEO_KIND = 'cafe.thunderbird.video.track';

// Published Dec 4 2026 (renderer-host 0.4.0, Round B of mixed sources, claude/muxl-mixed-sources-notes.md): draws the
// source line and Credits' Sources box from each piece's { source } (answers.js). (0.2.0 and 0.3.0 pinned
// 3n3mocoaxjf2m, Dec 1, which says who checked by the host's own name; keep it: the blog's 0.2.0 loads it. 0.1.0 pinned
// 3n3l3vhqeqs2f, Nov 30, which says "Raku".)
export const CLIPS = Object.freeze({ name: 'Clips', uri: 'at://did:plc:6vxjigxrqizmbo56gojxico3/ing.dasl.masl/3n3ua655ynj2x',
  cid: 'bafyreidscldquo5lcqkeilp3b2t4isqfylryomsebssm3arjitvqmrhlzm' });
