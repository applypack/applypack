import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseHostList } from './link-list';

test('reads one host a line and leaves out everything else', () => {
  const text = [
    '# Title: Phishing Domains Blocklist',
    '! Updated: 2026-12-02',
    '',
    'accounts-google.wallet-veriffy.com',
    '  Allegro.JFdaily.SBS  ',
    'accounts-google.wallet-veriffy.com',
    '185.12.3.4',
    'https://example.com/login',
    'no spaces allowed.com',
    '<script>alert(1)</script>',
    '0002985647.weebly.com',
  ].join('\n');
  assert.deepEqual(parseHostList(text), ['accounts-google.wallet-veriffy.com', 'allegro.jfdaily.sbs', '0002985647.weebly.com']);
});

test('reads Windows line ends and an empty file', () => {
  assert.deepEqual(parseHostList('a.example.com\r\nb.example.com\r\n'), ['a.example.com', 'b.example.com']);
  assert.deepEqual(parseHostList(''), []);
});
