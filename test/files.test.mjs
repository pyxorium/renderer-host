// The kept-files store (files.js, a copy of Raku's): one download per file, kept, the allowance spent, fresh copies.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createFileStore } from '../src/files.js';

test('a file is fetched once, then kept; each answer is a fresh copy; the allowance is spent each time', async () => {
  let n = 0;
  const fetchImpl = async () => { n += 1; return new Response(new Uint8Array([1, 2, 3, 4])); };
  const files = createFileStore({ fetchImpl });
  const budget = { left: 100 };
  const [a, b] = await Promise.all([files.get('https://pds.example.com', 'did:plc:x', 'bafkreia', budget), files.get('https://pds.example.com', 'did:plc:x', 'bafkreia', budget)]);
  assert.equal(n, 1);
  assert.notEqual(a, b);
  assert.deepEqual(new Uint8Array(a), new Uint8Array([1, 2, 3, 4]));
  await files.get('https://pds.example.com', 'did:plc:x', 'bafkreia', budget);
  assert.equal(n, 1, 'kept');
  assert.equal(budget.left, 88);
  assert.equal(files.keptBytes, 4);
});

test('a file larger than the allowance is stopped; a 404 is null', async () => {
  const files = createFileStore({ fetchImpl: async () => new Response(new Uint8Array(50)) });
  await assert.rejects(files.get('https://pds.example.com', 'did:plc:x', 'bafkreib', { left: 10 }), (e) => e.code === 'too-large');
  const none = createFileStore({ fetchImpl: async () => new Response('', { status: 404 }) });
  assert.equal(await none.get('https://pds.example.com', 'did:plc:x', 'bafkreic', { left: 10 }), null);
});

test('the oldest files go once more than keepBytes are kept', async () => {
  const files = createFileStore({ fetchImpl: async () => new Response(new Uint8Array(6)), limits: { fileMs: 1000, keepBytes: 10 } });
  await files.get('https://pds.example.com', 'did:plc:x', 'bafkreid', { left: 100 });
  await files.get('https://pds.example.com', 'did:plc:x', 'bafkreie', { left: 100 });
  assert.equal(files.keptBytes, 6);
});
