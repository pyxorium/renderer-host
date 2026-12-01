// Clips, the video renderer (pyxorium/renderer-tiles, video/tile/), pinned: the exact version every host loads unless it
// passes its own (claude/renderer-host-module-plan.md, RH7). A Clips version and the host code it needs go together
// (Nov 30: the version that shows S2PA signatures needs { pieceSigned }), so a tag of renderer-host means "this host
// code, tested with this Clips". Republishing Clips (node scripts/publish.mjs --video in C:\thunderbird-cafe\renderer-tiles
// prints the two values) means a new pin here, a new tag, and each host moving to it.
// Keep the earlier Clips records: posts and Raku name them (3n3l3vhqeqs2f: renderer-host 0.1.0 and Raku until it moves
// on, and the Doodle-Oop post; 3n3hqsmajta2h: the MUXL post's Clips alone; 3n3fk6nz7yw2i: the two concert posts).

/** The kind of record Clips plays (pyxorium/video-tracks' lexicon). */
export const VIDEO_KIND = 'cafe.thunderbird.video.track';

// Published Dec 1 2026: says who checked or fetched by the host's own name (host: { name }; plan RH13), "the page
// showing this video" without one. (0.1.0 pinned 3n3l3vhqeqs2f, Nov 30, which says "Raku".)
export const CLIPS = Object.freeze({ name: 'Clips', uri: 'at://did:plc:6vxjigxrqizmbo56gojxico3/ing.dasl.masl/3n3mocoaxjf2m',
  cid: 'bafyreignun4umfdjlk5r77leq6y2zpg3wglc62hniyjyhkq3it4hcoqnne' });
