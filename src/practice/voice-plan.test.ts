import { test } from 'node:test';
import assert from 'node:assert/strict';
import { castVoice, naturalStatus, pullLine, readVoiceSettings, voiceInUse } from './voice-plan';

const MAC = { platform: 'darwin', arch: 'arm64' };

test('the natural voice is a press away on an Apple silicon Mac with an Ollama that speaks', () => {
  assert.equal(naturalStatus({ ...MAC, ollama: { version: '0.40.13', speaks: false } }), 'absent');
  assert.equal(naturalStatus({ ...MAC, ollama: { version: '0.40.9', speaks: false } }), 'absent');
  assert.equal(naturalStatus({ ...MAC, ollama: { version: '0.39.0', speaks: false } }), 'needs_ollama');
  assert.equal(naturalStatus({ ...MAC, ollama: null }), 'needs_ollama');
  assert.equal(naturalStatus({ platform: 'win32', arch: 'x64', ollama: { version: '0.41.0', speaks: false } }), 'wrong_computer');
  // Docker on a Mac: this process is Linux, its Ollama is not.
  assert.equal(naturalStatus({ platform: 'linux', arch: 'arm64', ollama: { version: '0.40.13', speaks: true } }), 'installed');
});

test('with nothing chosen the best voice already here speaks, and never one that sends the words away', () => {
  assert.equal(voiceInUse(null, 'installed'), 'natural');
  assert.equal(voiceInUse(null, 'absent'), 'computer');
  assert.equal(voiceInUse('computer', 'installed'), 'computer');
  assert.equal(voiceInUse('natural', 'needs_ollama'), 'computer');
  assert.equal(voiceInUse('online', 'installed'), 'online');
});

test('stored settings are read back, and what cannot be read is the default', () => {
  assert.deepEqual(readVoiceSettings(null), { voice: null, speed: 'normal', fetchedInto: null });
  assert.deepEqual(readVoiceSettings({ voice: 'online', speed: 'slower', fetchedInto: 'http://localhost:11434' }), { voice: 'online', speed: 'slower', fetchedInto: 'http://localhost:11434' });
  assert.deepEqual(readVoiceSettings({ voice: 'robot', speed: 'faster' }), { voice: null, speed: 'faster', fetchedInto: null });
});

test('a round keeps its own voice while the model has it', () => {
  assert.equal(castVoice('behavioral', ['default', 'Easton', 'Zoey']), 'Easton');
  assert.equal(castVoice('behavioral', []), 'default');
});

test('what Ollama says while it fetches', () => {
  // Recorded from Ollama 0.40.13.
  assert.deepEqual(pullLine('{"status":"pulling model","digest":"sha256:model","total":112861759,"completed":22380}'), { done: 22380, total: 112861759 });
  assert.equal(pullLine('{"status":"pulling manifest"}'), null);
  assert.equal(pullLine('{"status":"success"}'), 'success');
  assert.deepEqual(pullLine('{"error":"pull model manifest: file does not exist"}'), { error: 'pull model manifest: file does not exist' });
  assert.equal(pullLine('<html>'), null);
});
