import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  channelFor,
  escapeMarkdownV2,
  escapeMarkdownV2Url,
  formatJobMessage,
  formatPackNotice,
  formatPageChangeMessage,
  formatPlaceLine,
  formatSalary,
  formatSourceHealthLine,
  formatTelegramDigest,
  sendParts,
} from './notifier';
import { withLocale } from './i18n/locale';
import { heldTitle } from './jobs/held-alerts';
import type { AlertJob } from './types';

describe('channelFor', () => {
  it('says there is no chat before it says the switch is off — with no chat nothing waits', () => {
    assert.equal(channelFor(0, false), 'no-targets');
    assert.equal(channelFor(0, true), 'no-targets');
    assert.equal(channelFor(2, false), 'alerts-off');
    assert.equal(channelFor(1, true), 'open');
  });
});

describe('sendParts', () => {
  const sender = (failAt: number | null) => {
    const out: string[] = [];
    const send = async (text: string) => {
      if (out.length === failAt) throw new Error(`refused part ${failAt}`);
      out.push(text);
    };
    return { out, send };
  };

  it('sends every part in order', async () => {
    const { out, send } = sender(null);
    assert.deepEqual(await sendParts(['a', 'b', 'c'], send), { sent: 3 });
    assert.deepEqual(out, ['a', 'b', 'c']);
  });

  it('throws when the first part is refused: nothing arrived, so a retry repeats nothing', async () => {
    const { send } = sender(0);
    await assert.rejects(sendParts(['a', 'b'], send), /refused part 0/);
  });

  it('counts a message cut short as reached, and hands the error back instead of throwing', async () => {
    const { out, send } = sender(2);
    const result = await sendParts(['a', 'b', 'c', 'd'], send);
    assert.equal(result.sent, 2);
    assert.match(String(result.error), /refused part 2/);
    assert.deepEqual(out, ['a', 'b']);
  });
});

describe('formatTelegramDigest', () => {
  const job = {
    title: 'Backend Engineer',
    companyName: 'Acme',
    location: 'Remote',
    url: 'https://example.com/jobs/1',
    fitScore: 80,
    salaryMin: null,
    salaryMax: null,
    techMatch: [],
    redFlags: [],
    summary: '',
  } satisfies AlertJob;

  it('counts the unlisted matches in the header and says where they are', () => {
    const parts = formatTelegramDigest([job, job], [], 'While you were away', 5);
    assert.match(parts[0]!, /^\*While you were away — 7 matches\*/);
    assert.ok(parts.at(-1)!.endsWith('…and 5 more on the Jobs page, under New\\.'));
  });

  it('says nothing about more when everything is listed', () => {
    const parts = formatTelegramDigest([job], [], 'Daily digest');
    assert.match(parts[0]!, /^\*Daily digest — 1 match\*/);
    assert.ok(!parts.join('').includes('more on the Jobs page'));
  });

  it('says unscored jobs in one line and never counts them as matches', () => {
    // The live case (#392): forty rows stored while paused opened the recap as "40 matches", each "fit 0/100".
    const parts = formatTelegramDigest([job], [], 'Daily digest', 0, 40);
    assert.match(parts[0]!, /^\*Daily digest — 1 match\*/);
    assert.ok(parts.at(-1)!.endsWith('40 new jobs are stored without a score and are not listed as a match — see the Jobs page, under New\\.'), parts.at(-1));
    assert.ok(!parts.join('').includes('fit 0/100'));
  });

  it('a recap of unscored jobs alone says there is no match, then how many wait', () => {
    const [only, ...rest] = formatTelegramDigest([], [], 'Daily digest', 0, 1);
    assert.deepEqual(rest, []);
    assert.equal(only, 'No new matches since the last digest\\.\n\n1 new job is stored without a score and is not listed as a match — see the Jobs page, under New\\.');
    assert.equal(formatTelegramDigest([], [], 'Daily digest')[0], 'No new matches since the last digest\\.');
  });

  it('names an interview ahead with nothing practised in a line of its own, with the way there', () => {
    const ahead = [{ jobId: 7, title: 'Backend Engineer', companyName: 'Acme' }];
    const [only] = formatTelegramDigest([], [], 'Daily digest', 0, 0, 'http://127.0.0.1:4747', ahead);
    assert.ok(only!.includes('Backend Engineer — Acme'));
    assert.ok(only!.includes('jobs/7?tab\\=interview\\#rounds'), only);
    assert.ok(formatTelegramDigest([job], [], 'Daily digest', 0, 0, null, ahead).at(-1)!.includes('not practised'));
  });

  it('writes no Apply line for a job that has no link, in the alert and in the recap (#360)', () => {
    // A posting saved as text or a PDF has no page address, and its alert ended "[Apply →]()".
    for (const url of ['', '   ', 'N/A', 'javascript:alert(1)']) {
      const saved = { ...job, url, attribution: 'From your folder: Saved postings / role.md' };
      const alert = formatJobMessage(saved);
      assert.doesNotMatch(alert, /Apply|\]\(/, url);
      assert.equal(alert.split('\n').at(-1), 'From your folder: Saved postings / role\\.md', url);
      assert.doesNotMatch(formatTelegramDigest([saved], [], 'Daily digest').join('\n'), /Apply|\]\(/, url);
    }
    assert.ok(formatJobMessage(job).endsWith('[Apply →](https://example.com/jobs/1)'));
  });
});

describe('formatSalary', () => {
  it('returns em-dash when both bounds are null', () => {
    assert.equal(formatSalary(null, null), '—');
  });

  it('formats a closed range, the symbol once', () => {
    assert.equal(formatSalary(140000, 180000), '$140k-180k');
  });

  it('formats min-only as $Nk+', () => {
    assert.equal(formatSalary(150000, null), '$150k+');
  });

  it('formats max-only as "up to $Nk"', () => {
    assert.equal(formatSalary(null, 200000), 'up to $200k');
  });

  it('rounds to nearest thousand', () => {
    assert.equal(formatSalary(149500, 150500), '$150k-151k');
  });

  it('shows the posting\'s own money and period when it is not USD a year', () => {
    assert.equal(formatSalary(60000, 80000, 'EUR', 'year'), '€60k-80k');
    assert.equal(formatSalary(20200, 27600, 'PLN', 'month'), 'zł20k-28k/mo');
    // Rows stored before the columns existed carry nulls and stay dollars.
    assert.equal(formatSalary(140000, 180000, null, null), '$140k-180k');
  });
});

describe('escapeMarkdownV2', () => {
  it('escapes all reserved MarkdownV2 characters', () => {
    const reserved = '_*[]()~`>#+-=|{}.!\\';
    const out = escapeMarkdownV2(reserved);
    // Each reserved char must be preceded by a backslash.
    for (const c of reserved) {
      assert.ok(out.includes(`\\${c}`), `missing escape for "${c}" in "${out}"`);
    }
  });

  it('passes through normal text unchanged', () => {
    assert.equal(escapeMarkdownV2('Senior PHP Engineer'), 'Senior PHP Engineer');
  });

  it('escapes a single dot (common Telegram footgun)', () => {
    assert.equal(escapeMarkdownV2('5.0'), '5\\.0');
  });

  it('handles parentheses correctly', () => {
    assert.equal(escapeMarkdownV2('Square (Block)'), 'Square \\(Block\\)');
  });

  it('escapes pre-existing backslashes', () => {
    assert.equal(escapeMarkdownV2('a\\b'), 'a\\\\b');
  });
});

describe('escapeMarkdownV2Url', () => {
  it('escapes only ) and \\ — not the rest', () => {
    assert.equal(
      escapeMarkdownV2Url('https://example.com/jobs?id=1&q=php'),
      'https://example.com/jobs?id=1&q=php',
    );
  });

  it('escapes a closing parenthesis in a URL', () => {
    assert.equal(
      escapeMarkdownV2Url('https://example.com/jobs/(test)'),
      'https://example.com/jobs/(test\\)',
    );
  });

  it('escapes a backslash in a URL', () => {
    assert.equal(
      escapeMarkdownV2Url('https://example.com/a\\b'),
      'https://example.com/a\\\\b',
    );
  });
});

describe('formatJobMessage', () => {
  const base = {
    title: 'Senior Engineer',
    companyName: 'Acme',
    location: 'Remote',
    url: 'https://example.com/jobs/1',
    fitScore: 88,
    salaryMin: null,
    salaryMax: null,
    techMatch: [],
    redFlags: [],
    summary: '',
  };

  it('omits the cross-listing line when there is none', () => {
    assert.equal(formatJobMessage(base).includes('Also listed at'), false);
    assert.equal(
      formatJobMessage({ ...base, crossListedAt: null }).includes('Also listed at'),
      false,
    );
  });

  it('escapes the hyphens in apply-link flags', () => {
    // Every red flag is kebab-case and MarkdownV2 treats "-" as reserved, so
    // one unescaped hyphen makes Telegram reject the whole alert.
    const msg = formatJobMessage({
      ...base,
      redFlags: ['stack-mismatch', 'apply-url-not-an-application'],
    });
    assert.match(msg, /Flags: stack\\-mismatch, apply\\-url\\-not\\-an\\-application/);
  });

  it('opens with the search name when several are running (ADR 0028)', () => {
    assert.match(formatJobMessage({ ...base, matchedProfile: 'Backend' }), /^\*Backend — fit 88\/100\*/);
    assert.match(formatJobMessage(base), /^\*New role match — fit 88\/100\*/);
  });

  // ADR 0036: with alertPolicy = 'all' the row may be below every threshold,
  // so the header must not call it a match.
  it('says "new posting" for a watched company, whatever the score', () => {
    const msg = formatJobMessage({ ...base, watched: true, companyName: '★ Acme', fitScore: 12 });
    assert.match(msg, /^\*★ New posting — fit 12\/100\*/);
    assert.match(msg, /@ ★ Acme/);
  });

  it('lets the watched header win over the search name — one header, not two', () => {
    assert.match(
      formatJobMessage({ ...base, watched: true, matchedProfile: 'Backend' }),
      /^\*★ New posting/,
    );
  });

  it('escapes the cross-listed company name', () => {
    // Parentheses, dots and hyphens all need escaping in MarkdownV2 — an
    // unescaped one makes Telegram reject the entire message.
    const msg = formatJobMessage({ ...base, crossListedAt: 'Acme (US) Inc. - Jobs' });
    assert.match(msg, /Also listed at Acme \\\(US\\\) Inc\\\. \\- Jobs/);
    assert.match(msg, /apply through one channel only/);
  });
});

describe('formatPageChangeMessage', () => {
  const acme = { companyName: 'Acme (EU) Ltd.', url: 'https://acme.com/careers?x=1' };

  it('says what it knows and no more', () => {
    const msg = formatPageChangeMessage([acme]);
    assert.match(msg, /^\*★ A watched careers page changed\*/);
    assert.match(msg, /cannot read this page for jobs/);
  });

  it('counts them when several changed', () => {
    const msg = formatPageChangeMessage([acme, { companyName: 'Beta', url: 'https://beta.io/jobs' }]);
    assert.match(msg, /^\*★ 2 watched careers pages changed\*/);
  });

  it('escapes the company name — parentheses and dots are reserved in MarkdownV2', () => {
    assert.match(formatPageChangeMessage([acme]), /Acme \\\(EU\\\) Ltd\\\./);
  });

  it('links each page so the reader can go and look', () => {
    assert.match(formatPageChangeMessage([acme]), /\]\(https:\/\/acme\.com\/careers\?x=1\)/);
  });
});

describe('formatSourceHealthLine', () => {
  it('is empty when nothing is quiet, so the digest gains no line', () => {
    assert.equal(formatSourceHealthLine([]), '');
  });

  it('names the source, its vendor and the streak', () => {
    const line = formatSourceHealthLine([
      { name: 'Pleo', atsType: 'GREENHOUSE', status: 'slug_gone', streak: 4 },
    ]);
    assert.match(line, /1 quiet source\*/);
    assert.match(line, /Pleo/);
    assert.match(line, /GREENHOUSE/);
    assert.match(line, /slug not found/);
    assert.match(line, /4/);
  });

  it('pluralises and joins several sources', () => {
    const line = formatSourceHealthLine([
      { name: 'Pleo', atsType: 'GREENHOUSE', status: 'slug_gone', streak: 4 },
      { name: 'Plaid', atsType: 'LEVER', status: 'slug_gone', streak: 3 },
    ]);
    assert.match(line, /2 quiet sources\*/);
    assert.match(line, /Pleo.*Plaid/);
  });

  it('escapes MarkdownV2 in the company name and the parenthesised detail', () => {
    const line = formatSourceHealthLine([
      { name: 'Acme (EU) - Ltd.', atsType: 'LEVER', status: 'rate_limit', streak: 3 },
    ]);
    assert.match(line, /Acme \\\(EU\\\) \\- Ltd\\\./);
    // The literal parens we add around the detail are escaped too.
    assert.ok(!/[^\\]\(GREENHOUSE|[^\\]\(LEVER/.test(line));
  });

  it('names a folder in a folder’s words, not a board’s (#478)', () => {
    const line = formatSourceHealthLine([{ name: 'Inbox', atsType: 'FOLDER', status: 'slug_gone', streak: 3 }]);
    assert.match(line, /folder not found ×3/);
    assert.doesNotMatch(line, /slug/);
  });

  it('never calls a rate limit a dead slug', () => {
    const line = formatSourceHealthLine([
      { name: 'X', atsType: 'WORKABLE', status: 'rate_limit', streak: 3 },
    ]);
    assert.match(line, /rate\\-limited/);
    assert.doesNotMatch(line, /slug not found/);
  });

  it('caps the list so a total outage cannot overflow the message limit', () => {
    const many = Array.from({ length: 71 }, (_, i) => ({
      name: `Company number ${i}`,
      atsType: 'GREENHOUSE',
      status: 'network',
      streak: 3,
    }));
    const line = formatSourceHealthLine(many);
    assert.match(line, /71 quiet sources\*/);
    assert.match(line, /and 63 more/);
    assert.ok(line.length < 1000, `line was ${line.length} chars`);
  });

  it('names every source when there are few enough', () => {
    const few = Array.from({ length: 8 }, (_, i) => ({
      name: `C${i}`,
      atsType: 'LEVER',
      status: 'slug_gone',
      streak: 3,
    }));
    assert.doesNotMatch(formatSourceHealthLine(few), /more/);
  });

  it('renders a status it has never seen without crashing', () => {
    const line = formatSourceHealthLine([
      { name: 'X', atsType: 'ASHBY', status: null, streak: 3 },
    ]);
    assert.match(line, /not fetched yet/);
  });
});

describe('formatPlaceLine', () => {
  const base = {
    title: 't', companyName: 'c', location: '', url: 'u', fitScore: 90,
    salaryMin: null, salaryMax: null, techMatch: [], redFlags: [], summary: '',
  };

  it('carries the flags and adds the arrangement the words do not say (ADR 0033)', () => {
    assert.equal(
      formatPlaceLine({ ...base, location: 'Hybrid · Berlin, Germany', countries: ['DE'], workplace: 'HYBRID' }),
      '🇩🇪 Hybrid · Berlin, Germany',
    );
    assert.equal(
      formatPlaceLine({ ...base, location: 'Kyiv, Ukraine', countries: ['UA'], workplace: 'HYBRID' }),
      '🇺🇦 Kyiv, Ukraine · hybrid',
    );
    assert.equal(
      formatPlaceLine({ ...base, location: 'Remote', countries: ['PL', 'DE'], workplace: 'REMOTE' }),
      '🇵🇱🇩🇪 Remote',
    );
  });

  it('falls back to the arrangement, then to Remote, when the posting names no place', () => {
    assert.equal(formatPlaceLine({ ...base, location: '', countries: [], workplace: 'ONSITE' }), 'On-site');
    assert.equal(formatPlaceLine({ ...base, location: '', countries: [], workplace: 'UNKNOWN' }), 'Remote');
    assert.equal(formatPlaceLine({ ...base, location: 'Anywhere' }), 'Anywhere');
  });
});

/**
 * The characters MarkdownV2 reserves that are left bare once every escape and
 * every link's URL (its own grammar: only `)` and `\\` are escaped there) is
 * set aside — which must be the markup the formatter wrote, nothing else.
 */
function bareReserved(text: string): Set<string> {
  const bare = new Set<string>();
  const outsideUrls = text.replace(/\]\((?:\\.|[^\\)])*\)/g, ']');
  for (let i = 0; i < outsideUrls.length; i++) {
    const ch = outsideUrls[i]!;
    if (ch === '\\') i++;
    else if ('_*[]()~`>#+-=|{}.!'.includes(ch)) bare.add(ch);
  }
  return bare;
}

describe('a message in the language of the run (ADR 0061)', () => {
  const job: AlertJob = {
    title: 'Senior Engineer (Node.js)',
    companyName: 'Acme Inc.',
    location: 'Kyiv, Ukraine',
    countries: ['UA'],
    workplace: 'HYBRID',
    url: 'https://example.com/jobs/1?q=(a)',
    fitScore: 88,
    salaryMin: null,
    salaryMax: null,
    techMatch: ['node.js'],
    redFlags: ['no-salary-listed'],
    summary: '',
    crossListedAt: 'Acme (EU) - Jobs',
  };
  const quiet = [{ name: 'Pleo', atsType: 'LEVER', status: 'rate_limit', streak: 3 }];

  it('writes an alert in Ukrainian with no reserved character left bare', () => {
    const msg = withLocale('uk', () => formatJobMessage(job));
    assert.match(msg, /^\*Новий збіг — відповідність 88\/100\*/);
    assert.match(msg, /🇺🇦 Kyiv, Ukraine · гібридно/);
    assert.doesNotMatch(msg, /New role match|Tech:|Flags:|Also listed|Apply/);
    assert.deepEqual([...bareReserved(msg)].sort(), ['*', '[', ']']);
  });

  it('writes the held delivery in Ukrainian, the catalog\'s own full stop and brackets escaped', () => {
    const parts = withLocale('uk', () => formatTelegramDigest([job], quiet, heldTitle(), 5));
    assert.match(parts[0]!, /^\*Поки вас не було — 6 збігів\*\n⚠️ \*1 тихе джерело\* — Pleo \\\(LEVER, ліміт запитів ×3\\\)/);
    assert.ok(parts.at(-1)!.endsWith('у вкладці «Нова»\\.'), parts.at(-1));
    for (const part of parts) assert.deepEqual([...bareReserved(part)].sort(), ['*', '[', ']']);
  });

  it('writes the unscored line in Ukrainian with its plural forms', () => {
    const line = (n: number) => withLocale('uk', () => formatTelegramDigest([], [], 'x', 0, n))[0]!;
    assert.match(line(1), /1 нова вакансія збережена без оцінки й не показана серед збігів/);
    assert.match(line(3), /3 нові вакансії збережені без оцінки й не показані серед збігів/);
    assert.match(line(40), /40 нових вакансій збережено без оцінки й не показано серед збігів/);
  });

  it('stays English outside a run, as the tests above assert', () => {
    assert.match(formatJobMessage(job), /^\*New role match — fit 88\/100\*/);
  });
});

describe('links into the dashboard (#487)', () => {
  const job: AlertJob = {
    jobId: 42,
    title: 'Senior Engineer',
    companyName: 'Acme',
    location: 'Remote',
    url: 'https://example.com/jobs/1',
    fitScore: 88,
    salaryMin: null,
    salaryMax: null,
    techMatch: [],
    redFlags: [],
    summary: '',
  };
  const address = 'https://home.example.com/apply-pack';

  it('adds the posting\'s page under Apply only when the address is set, written out', () => {
    assert.ok(formatJobMessage(job).endsWith('[Apply →](https://example.com/jobs/1)'));
    const linked = formatJobMessage(job, address);
    // A text link Telegram refuses (127.0.0.1, a host on the home network) would cost the alert; a written-out address cannot.
    assert.ok(linked.endsWith('[Apply →](https://example.com/jobs/1)\nOpen in ApplyPack → https://home\\.example\\.com/apply\\-pack/jobs/42'), linked);
    assert.deepEqual([...bareReserved(linked)].sort(), ['*', '[', ']']);
  });

  it('links a posting with no page of its own, and nothing for a message that names no stored posting', () => {
    assert.ok(formatJobMessage({ ...job, url: '' }, 'http://127.0.0.1:4747').endsWith('\nOpen in ApplyPack → http://127\\.0\\.0\\.1:4747/jobs/42'));
    assert.doesNotMatch(formatJobMessage({ ...job, jobId: undefined }, address), /ApplyPack/);
    assert.match(formatTelegramDigest([job], [], 'Daily digest', 0, 0, address)[0]!, /Open in ApplyPack → https:\/\/home\\\.example/);
  });

  it('writes the packs message with each pack\'s tab under its line, every character escaped', () => {
    const [text, ...more] = formatPackNotice([
      { text: 'An application pack is ready:', link: null },
      { text: '• Senior Engineer (Node.js) — Acme (match 76 → 92)', link: 'https://home.example.com/jobs/7?tab=pack' },
    ]);
    assert.equal(more.length, 0);
    assert.equal(
      text,
      'An application pack is ready:\n• Senior Engineer \\(Node\\.js\\) — Acme \\(match 76 → 92\\)\n  https://home\\.example\\.com/jobs/7?tab\\=pack',
    );
    assert.deepEqual([...bareReserved(text!)], []);
    assert.deepEqual(formatPackNotice([{ text: 'x.y', link: null }]), ['x\\.y']);
  });

  it('splits a long packs message under Telegram\'s limit instead of losing it whole', () => {
    const line = { text: `• ${'Senior Platform Engineer, Payments Infrastructure '.repeat(3)}— Acme`, link: 'http://192.168.1.20:4747/jobs/1234?tab=pack' };
    const parts = formatPackNotice(Array.from({ length: 24 }, () => line));
    assert.ok(parts.length > 1);
    assert.ok(parts.every((p) => p.length <= 4096));
    assert.equal(parts.join('\n').split('\n').length, 48);
  });
});
