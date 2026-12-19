import { test } from 'node:test';
import assert from 'node:assert/strict';
import { NO_ANSWER } from './postgres-setup';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { MAX_RESTARTS, MIN_NODE, RESTART_WINDOW_MS, childExecArgv, isLauncherCommand, isLauncherMessage, lockHolder, nodeTooOld, restartDecision } from './supervise';

test('a crash is retried after a delay that grows with each recent crash', () => {
  const now = 1_000_000;
  assert.deepEqual(restartDecision([], now), { restart: true, delayMs: 1_000 });
  assert.deepEqual(restartDecision([now - 5_000], now), { restart: true, delayMs: 2_000 });
  assert.deepEqual(restartDecision([now - 9_000, now - 5_000, now - 1_000], now), { restart: true, delayMs: 8_000 });
});

test('a process that keeps crashing stops the launcher instead of looping', () => {
  const now = 1_000_000;
  const often = Array.from({ length: MAX_RESTARTS }, (_, i) => now - i * 1_000);
  assert.equal(restartDecision(often, now).restart, false);
  // The same number of crashes spread over a long time is not a loop.
  const spread = Array.from({ length: MAX_RESTARTS }, (_, i) => now - RESTART_WINDOW_MS - i * 1_000);
  assert.equal(restartDecision(spread, now).restart, true);
});

test('only the two message shapes the launcher speaks are recognised', () => {
  assert.equal(isLauncherMessage({ type: 'ready' }, 'ready'), true);
  assert.equal(isLauncherMessage({ type: 'ready' }, 'shutdown'), false);
  assert.equal(isLauncherMessage('ready', 'ready'), false);
  assert.equal(isLauncherMessage(null, 'shutdown'), false);
});

test('a lock file names a live launcher only when that PID runs the launcher', () => {
  assert.equal(isLauncherCommand('node /Users/jane/applypack/dist/local/launcher.js'), true);
  assert.equal(isLauncherCommand('"C:\\Program Files\\nodejs\\node.exe" C:\\apps\\applypack\\dist\\local\\launcher.js db'), true);
  assert.equal(isLauncherCommand('/usr/bin/vim notes.txt'), false);
  assert.equal(isLauncherCommand(null), false);
});

// A Windows CI run: `npm run stop` said "ApplyPack is not running." 15.3 s after it started — the limit on the
// PowerShell look — and left the launcher running.
test('who holds the lock: no answer in time is never read as nobody', () => {
  const launcher = 'node /Users/jane/applypack/dist/local/launcher.js';
  assert.equal(lockHolder(launcher, true), 'launcher');
  // The process is gone, or the number now belongs to something else: what a killed run left.
  assert.equal(lockHolder(null, false), 'nobody');
  assert.equal(lockHolder('/usr/bin/vim notes.txt', true), 'nobody');
  // The look got nothing in time and the process is there: it may well be ApplyPack.
  assert.equal(lockHolder(NO_ANSWER, true), 'unsure');
  // The look got nothing, and no such process exists: nothing to be unsure about.
  assert.equal(lockHolder(NO_ANSWER, false), 'nobody');
});

test('a child keeps the launcher flags and starts with Web Storage off where its Node has it', () => {
  // Node 26 printed "localStorage is not available" on every start: the docx library looks for it.
  assert.deepEqual(childExecArgv(['--enable-source-maps'], new Set(['--experimental-webstorage'])), ['--enable-source-maps', '--no-experimental-webstorage']);
  // A Node without Web Storage is passed nothing it does not know.
  assert.deepEqual(childExecArgv([], new Set(['--enable-source-maps'])), []);
});

// On 22.11 the launcher started and the dashboard died on require() of an ES module.
test('a Node.js older than the first that loads the build is turned away by its minor too', () => {
  for (const old of ['18.20.4', '20.19.0', '22.0.0', '22.11.0']) assert.equal(nodeTooOld(old), true, old);
  for (const fine of ['22.12.0', '22.20.0', '23.0.0', '24.11.1', '26.0.0']) assert.equal(nodeTooOld(fine), false, fine);
});

test('package.json and the install guide name the same minimum as the launcher', () => {
  const root = join(__dirname, '..', '..');
  const engines = (JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as { engines: { node: string } }).engines.node;
  assert.equal(engines, `>=${MIN_NODE}`);
  for (const doc of ['README.md', 'docs/install.md', 'CONTRIBUTING.md']) {
    assert.ok(readFileSync(join(root, doc), 'utf8').includes(`${MIN_NODE} or newer`), doc);
  }
});
