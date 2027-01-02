import { test } from 'node:test';
import assert from 'node:assert/strict';
import { listsModel, parseModelList, parseOllamaContextLength, parseOllamaTags, preferredModel, windowForUseIt } from './server-models';

test('a model list is its ids, once each and sorted; anything else is no list', () => {
  assert.deepEqual(parseModelList({ object: 'list', data: [{ id: 'qwen2.5:14b' }, { id: 'llama3.1:8b' }, { id: 'llama3.1:8b' }] }), [
    'llama3.1:8b',
    'qwen2.5:14b',
  ]);
  assert.deepEqual(parseModelList({ data: [] }), []);
  assert.equal(parseModelList({ models: ['x'] }), null);
  assert.equal(parseModelList(null), null);
});

test('the model offered first is a chat model when the server has one', () => {
  assert.equal(preferredModel(['all-minilm:latest', 'llama3.1:8b', 'nomic-embed-text:latest']), 'llama3.1:8b');
  assert.equal(preferredModel(['bge-m3:latest', 'qwen2.5:7b']), 'qwen2.5:7b');
  assert.equal(preferredModel(['nomic-embed-text:latest']), 'nomic-embed-text:latest');
  // Ollama's text-to-speech model, newest pull first as /api/tags lists them.
  assert.equal(preferredModel(['phonon:latest', 'gemma4:26b', 'gemma4:e4b']), 'gemma4:26b');
  assert.equal(preferredModel([]), null);
});

test('a model named without its tag is the one Ollama lists as :latest', () => {
  assert.equal(listsModel(['llama3.1:latest'], 'llama3.1'), true);
  assert.equal(listsModel(['llama3.1:8b'], 'llama3.1:8b'), true);
  assert.equal(listsModel(['llama3.1:8b'], 'llama3.1'), false);
});

test("Ollama's /api/tags reads as the same list", () => {
  assert.deepEqual(
    parseOllamaTags({ models: [{ name: 'qwen2.5:14b', size: 9_000_000_000 }, { name: 'llama3.1:8b', details: { family: 'llama' } }] }),
    ['llama3.1:8b', 'qwen2.5:14b'],
  );
  assert.equal(parseOllamaTags({ data: [{ id: 'x' }] }), null);
});

test('a model Ollama says cannot complete text is not listed as a text model', () => {
  // /api/tags of Ollama 0.40.13 with its speech model pulled last, cut to the fields read.
  const tags = {
    models: [
      { name: 'phonon:latest', details: { family: '', runner: 'mlx' }, capabilities: ['speech'] },
      { name: 'gemma4:26b', details: { family: 'gemma4' }, capabilities: ['completion', 'vision', 'tools', 'thinking'] },
      { name: 'gemma4:e4b', details: { family: 'gemma4' }, capabilities: ['completion', 'vision', 'audio', 'tools', 'thinking'] },
    ],
  };
  assert.deepEqual(parseOllamaTags(tags), ['gemma4:26b', 'gemma4:e4b']);
  assert.deepEqual(parseOllamaTags({ models: [{ name: 'phonon:latest', capabilities: ['speech'] }, { name: 'qwen2.5:7b', capabilities: ['completion'] }] }), ['qwen2.5:7b']);
  assert.deepEqual(parseOllamaTags({ models: [{ name: 'embeddinggemma:latest', capabilities: ['embedding'] }, { name: 'phonon:latest', capabilities: ['speech'] }] }), []);
});

test('a list that does not say what a model is for keeps every model', () => {
  assert.deepEqual(parseOllamaTags({ models: [{ name: 'phonon:latest' }, { name: 'llama3.1:8b', capabilities: [] }, { name: 'qwen2.5:7b', capabilities: 'completion' }] }), [
    'llama3.1:8b',
    'phonon:latest',
    'qwen2.5:7b',
  ]);
  // The name is then what keeps a speech model from being offered first.
  assert.equal(preferredModel(['phonon:latest', 'qwen2.5:7b']), 'qwen2.5:7b');
});

test("a model's own context length is read out of Ollama's /api/show", () => {
  assert.equal(parseOllamaContextLength({ model_info: { 'general.architecture': 'gemma3', 'gemma3.context_length': 131_072 } }), 131_072);
  assert.equal(parseOllamaContextLength({ model_info: { 'llama.context_length': '8192' } }), null);
  assert.equal(parseOllamaContextLength({ details: { family: 'llama' } }), null);
  assert.equal(parseOllamaContextLength(null), null);
});

test('"Use it" picks 32k only for a model that allows it, and never over a window the person chose (#523)', () => {
  assert.equal(windowForUseIt(262_144, null), 32_768);
  assert.equal(windowForUseIt(32_768, null), 32_768);
  assert.equal(windowForUseIt(8_192, null), null);
  assert.equal(windowForUseIt(null, null), null);
  assert.equal(windowForUseIt(262_144, 16_384), null);
});
