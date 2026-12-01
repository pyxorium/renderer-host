// Clips' pin (clips.js, RH7): the version every host loads unless it passes its own.
import test from 'node:test';
import assert from 'node:assert/strict';
import { CLIPS, VIDEO_KIND } from '../src/clips.js';
import * as all from '../src/index.js';

test('Clips is pinned by its record\'s address and CID, published from thunderbird.cafe', () => {
  assert.equal(CLIPS.name, 'Clips');
  assert.match(CLIPS.uri, /^at:\/\/did:plc:6vxjigxrqizmbo56gojxico3\/ing\.dasl\.masl\/[a-z2-7]{13}$/);
  assert.match(CLIPS.cid, /^bafyrei[a-z2-7]{52}$/);
  assert.ok(Object.isFrozen(CLIPS));
  assert.equal(VIDEO_KIND, 'cafe.thunderbird.video.track');
});

test('everything can be had from the package\'s front door', () => {
  for (const name of ['CLIPS', 'createAnswers', 'createPinnedLoader', 'rawCid', 'TileChanged', 'readSignature', 'whoSigned', 'keyListedAt',
    'READY', 'UP', 'DOWN', 'recordPayload', 'readPieceRequest', 'pieceSource', 'readLinkRequest', 'linkAllowed', 'readPictureRequest', 'pictureSource',
    'fetchLimited', 'NetError', 'HOST_LIMITS']) assert.ok(name in all, name);
});
