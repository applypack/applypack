import { test } from 'node:test';
import assert from 'node:assert/strict';
import { allowedSource, PACK_BYTES, PACK_FILES, packFile, spaceNeeded } from './speech-pack';

test('every file of the speech model is pinned: one name, a size, a hash, an address it may come from', () => {
  assert.equal(new Set(PACK_FILES.map((f) => f.name)).size, PACK_FILES.length);
  for (const file of PACK_FILES) {
    assert.match(file.sha256, /^[0-9a-f]{64}$/, file.name);
    assert.ok(file.bytes > 0, file.name);
    assert.ok(allowedSource(file.url), file.url);
    assert.doesNotMatch(file.name, /\.\.|^\/|\\/, file.name);
  }
});

test('only the named hosts are downloaded from, and only over https', () => {
  assert.ok(allowedSource('https://us.aws.cdn.hf.co/xet-bridge-us/abc?X-Amz=1'));
  for (const address of ['http://huggingface.co/a', 'https://huggingface.co.evil.example/a', 'https://evilcdn.hf.co.example/a', 'https://cdn.hf.co.evil.example/a', 'https://huggingface.co:8443/a', 'https://127.0.0.1/a', 'not an address']) {
    assert.equal(allowedSource(address), false, address);
  }
});

test('a file is served by its exact name and nothing else', () => {
  assert.equal(packFile('config.json')?.bytes, 1_332);
  for (const name of ['../config.json', 'onnx', 'config.json.part', '/etc/passwd', '']) assert.equal(packFile(name), null, name);
});

test('the space asked for is what is still to come, with room to spare', () => {
  assert.ok(spaceNeeded(PACK_FILES) > PACK_BYTES);
  assert.ok(spaceNeeded([]) < spaceNeeded(PACK_FILES.slice(0, 1)));
});
