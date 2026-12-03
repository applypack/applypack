import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { linkDanger, setListedHosts } from './link-safety';

describe('linkDanger', () => {
  const safe = [
    'https://boards.greenhouse.io/acme/jobs/123',
    'https://jobs.lever.co/acme/abc',
    'https://www.google.com.ua/about/careers',
    'https://careers.google.com/jobs/results/1',
    'https://acme.com/careers/senior-engineer.net',
    'https://ceruleanjobs.com/jobs/retail-manager-paris/',
    'https://робота.укр/vacancy/1',
    'https://xn--80aaxitdbjk.xn--p1ai/jobs',
    'https://bit.ly/abc',
    'https://greenhouse-jobs.example/acme',
    'https://example.com/jobs?file=offer.exe',
    'https://日本語.jp/採用',
    'https://jobs.müller.de/stelle/1',
    'https://jobs.example/company/acme.com',
    'https://jobs.example/careers/senior-node.js',
  ];
  for (const url of safe) test(`leaves ${url}`, () => assert.equal(linkDanger(url), null));

  const cases: Array<[string, string, ReturnType<typeof linkDanger>]> = [
    ['a name before the @', 'https://boards.greenhouse.io@evil.example/acme', 'credentials'],
    ['a name and a password', 'https://user:pass@example.com/', 'credentials'],
    ['a bare IPv4 address', 'http://185.12.3.4/apply', 'ipHost'],
    ['an IPv4 address written as one number', 'http://3104572164/apply', 'ipHost'],
    ['an IPv4 address in hex', 'http://0xb90c0304/apply', 'ipHost'],
    ['an IPv6 address', 'http://[2001:db8::1]/apply', 'ipHost'],
    ['this machine', 'http://localhost:8080/apply', 'ipHost'],
    ['a Cyrillic letter inside a Latin name', 'https://greenhоuse.io/acme', 'mixedScript'],
    ['the same, written in punycode', 'https://xn--greenhuse-9jh.io/acme', 'mixedScript'],
    ['a name of Latin look-alikes only', 'https://аррӏе.com/jobs', 'mixedScript'],
    ['a vendor in front of another domain', 'https://boards.greenhouse.io.apply-now.example/acme', 'lookalike'],
    ['a sign-in site in front of another domain', 'https://linkedin.com.jobs-verify.example/login', 'lookalike'],
    ['a vendor before a long suffix', 'https://lever.co.xyz/acme', 'lookalike'],
    ['a program', 'https://example.com/vacancy/Offer.EXE', 'executable'],
    ['a program behind an encoded dot', 'https://example.com/vacancy/offer%2Escr', 'executable'],
    ['a disk image', 'https://example.com/files/details.dmg', 'executable'],
  ];
  for (const [name, url, want] of cases) test(`blocks ${name}`, () => assert.equal(linkDanger(url), want));

  test('says nothing about what is not a web address', () => {
    assert.equal(linkDanger('javascript:alert(1)'), null);
    assert.equal(linkDanger('not a url'), null);
    assert.equal(linkDanger(''), null);
  });
});

describe('a listed host', () => {
  test('is blocked whole, with or without www, and never by the domain above it', (t) => {
    t.after(() => setListedHosts(new Set()));
    assert.equal(linkDanger('https://login.bad.example/apply'), null);
    setListedHosts(new Set(['login.bad.example', 'evil-page.github.io']));
    assert.equal(linkDanger('https://login.bad.example/apply'), 'listed');
    assert.equal(linkDanger('https://www.login.bad.example/apply'), 'listed');
    assert.equal(linkDanger('https://evil-page.github.io/'), 'listed');
    assert.equal(linkDanger('https://bad.example/'), null);
    assert.equal(linkDanger('https://other.github.io/'), null);
  });
});
