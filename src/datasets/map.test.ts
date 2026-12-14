import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { BLOCKED_POSTING_HOSTS } from '../jobs/blocked-hosts';
import { findRows, type Row } from './rows';
import {
  MAPPING_FIELDS,
  MappingSchema,
  columnsOf,
  detectMapping,
  emptyMapping,
  fileDate,
  findJobRows,
  idNote,
  mapRow,
  mapRows,
  mappingFits,
  postingFields,
  readDate,
  alertsOff,
  readSourceConfig,
  sameMapping,
  sampleValue,
  usableMapping,
  weakId,
  type Mapping,
} from './map';

const NOW = new Date('2026-10-05T12:00:00Z');

function fixture(name: string): Row[] {
  const found = findRows(readFileSync(join(__dirname, 'fixtures', name), 'utf8'));
  if (!found.ok) throw new Error(found.error);
  return found.rows;
}

/** A detected mapping without its nulls, so an expectation lists only what was found. */
function found(rows: Row[]): Partial<Mapping> {
  const { mapping } = detectMapping(rows, NOW);
  return Object.fromEntries(Object.entries(mapping).filter(([, column]) => column !== null));
}

function jobsOf(name: string) {
  const rows = fixture(name);
  return mapRows(rows, detectMapping(rows, NOW).mapping, 7, NOW);
}

const mapping = (fields: Partial<Mapping>): Mapping => ({ ...emptyMapping(), ...fields });

describe('columnsOf', () => {
  it('lists top-level keys and the plain fields one level inside an object', () => {
    const columns = columnsOf(fixture('shape-nested-pay.json'));
    assert.ok(columns.includes('location'));
    assert.ok(columns.includes('location.countryCode'));
    assert.ok(columns.includes('salary.salaryMin'));
  });

  it('never offers a column about a person', () => {
    for (const name of ['shape-flat-two-links.json', 'shape-flat-work-type.json', 'shape-nested-pay.json', 'hostile.json']) {
      const people = columnsOf(fixture(name)).filter((c) => /poster|recruiter|contact|email|phone|author/i.test(c));
      assert.deepEqual(people, [], name);
    }
  });

  it('leaves out a list of objects and does not open a map of opaque keys', () => {
    const columns = columnsOf(fixture('shape-nested-everything.json'));
    assert.ok(columns.includes('attributes'));
    assert.equal(columns.some((c) => c.startsWith('attributes.')), false);
    assert.deepEqual(columnsOf([{ title: 'a', offices: [{ city: 'x' }], tags: ['a', 'b'] }]), ['title', 'tags']);
  });

  it('reads the keys of every sampled row, in first-seen order', () => {
    assert.deepEqual(columnsOf([{ a: 1 }, { b: 2, a: 3 }]), ['a', 'b']);
  });
});

describe('detectMapping: names', () => {
  it('flat rows with a listing link and an apply link', () => {
    assert.deepEqual(found(fixture('shape-flat-two-links.json')), {
      title: 'title',
      url: 'link',
      applyUrl: 'applyUrl',
      employer: 'companyName',
      description: 'descriptionHtml',
      location: 'location',
      postedAt: 'postedAt',
      id: 'id',
      salary: 'salary',
    });
  });

  it('flat rows that name the arrangement', () => {
    assert.deepEqual(found(fixture('shape-flat-work-type.json')), {
      title: 'title',
      url: 'url',
      applyUrl: 'applyUrl',
      employer: 'companyName',
      description: 'descriptionHtml',
      location: 'location',
      postedAt: 'postedDate',
      id: 'id',
      workplace: 'workType',
      salary: 'salary',
    });
  });

  it('rows with a nested place and nested pay', () => {
    assert.deepEqual(found(fixture('shape-nested-pay.json')), {
      title: 'title',
      url: 'jobUrl',
      applyUrl: 'applyUrl',
      employer: 'companyName',
      description: 'descriptionHtml',
      location: 'location',
      postedAt: 'datePublished',
      id: 'jobKey',
      country: 'location.countryCode',
      workplace: 'isRemote',
      salary: 'salary',
      salaryMin: 'salary.salaryMin',
      salaryMax: 'salary.salaryMax',
      salaryCurrency: 'salary.salaryCurrency',
      salaryPeriod: 'salary.salaryType',
      closed: 'expired',
    });
  });

  it('rows where the employer, the text, the place and the pay are all objects', () => {
    assert.deepEqual(found(fixture('shape-nested-everything.json')), {
      title: 'title',
      url: 'url',
      employer: 'employer',
      description: 'description.html',
      location: 'location',
      postedAt: 'datePublished',
      id: 'key',
      country: 'location.countryCode',
      salary: 'baseSalary',
      salaryMin: 'baseSalary.min',
      salaryMax: 'baseSalary.max',
      salaryCurrency: 'baseSalary.currencyCode',
      salaryPeriod: 'baseSalary.unitOfWork',
      closed: 'expired',
    });
  });

  it('a spreadsheet with the user’s own headers, however they are spaced or cased', () => {
    const rows = fixture('user-columns.csv');
    const detected = detectMapping(rows, NOW);
    assert.deepEqual(found(rows), {
      title: 'Position',
      url: 'Job link',
      employer: 'Organisation',
      description: 'About the role',
      location: 'Where',
      postedAt: 'Posted',
      salary: 'Pay',
    });
    assert.deepEqual(detected.guessed, ['description']);
    assert.equal(found([{ 'JOB_TITLE': 'a', 'Company Name': 'b', 'Apply-URL': 'https://rows.example/a' }]).title, 'JOB_TITLE');
  });

  it('passes over a named column whose cells are not that field', () => {
    const rows = [
      { title: 'a', url: 'n/a', link: 'https://rows.example/a', date: 'soon', posted: '2026-10-01' },
      { title: 'b', url: '', link: 'https://rows.example/b', date: 'later', posted: '2026-10-02' },
    ];
    assert.equal(found(rows).url, 'link');
    assert.equal(found(rows).postedAt, 'posted');
  });

  it('gives one column to one field', () => {
    const columns = Object.values(found(fixture('shape-nested-pay.json')));
    assert.equal(new Set(columns).size, columns.length);
  });
});

describe('detectMapping: values', () => {
  const text = 'x'.repeat(260);
  const rows: Row[] = Array.from({ length: 6 }, (_, i) => ({
    Field1: `Role number ${i}`,
    Field2: i % 2 === 0 ? 'Fennel Works' : 'Juniper Court',
    Field3: `https://rows.example/jobs/${i}`,
    Field4: 'https://rows.example/about',
    Field5: `2026-09-${10 + i}`,
    Field6: `${text} ${i}`,
    Field7: String(i * 3),
  }));

  it('reads unnamed columns off what they hold, and says it guessed', () => {
    const detected = detectMapping(rows, NOW);
    assert.deepEqual(found(rows), { url: 'Field3', employer: 'Field2', description: 'Field6', postedAt: 'Field5' });
    assert.deepEqual(detected.guessed, ['url', 'description', 'postedAt', 'employer']);
  });

  it('never guesses the title, so such a mapping is not usable until the user picks one', () => {
    const { mapping: detected } = detectMapping(rows, NOW);
    assert.equal(detected.title, null);
    assert.equal(usableMapping(detected), false);
    assert.equal(usableMapping({ ...detected, title: 'Field1' }), true);
  });

  it('does not take a repeated short column for the employer on a handful of rows', () => {
    assert.equal(found(rows.slice(0, 3)).employer, undefined);
  });
});

describe('mapRows: the four shapes', () => {
  it('flat rows: the apply link is the job’s link, markup is stripped once, a snippet says so', () => {
    const { jobs, thin, dropped } = jobsOf('shape-flat-two-links.json');
    assert.equal(jobs.length, 3);
    assert.deepEqual(dropped, { closed: 0, 'no-title': 0, 'no-identity': 0 });
    const [first, second, third] = jobs;
    assert.equal(first!.companyId, 7);
    assert.equal(first!.externalId, '4100000001');
    assert.equal(first!.url, 'https://careers.northwind.example/apply/be-17');
    assert.equal(first!.employer, 'Northwind Labs');
    assert.equal(first!.location, 'Berlin, Germany (Remote)');
    assert.equal(first!.postedAt.toISOString(), '2026-09-28T00:00:00.000Z');
    assert.match(first!.description, /^Salary: EUR 85,000 - 105,000 a year\.\n\nNorthwind Labs builds billing tools/);
    assert.match(first!.description, /\n• Five years of backend work\n• PostgreSQL and Redis in production/);
    assert.doesNotMatch(first!.description, /<|Sample Poster/);
    assert.equal(first!.locationHints, undefined);

    assert.equal(second!.url, 'https://listings.example/jobs/view/4100000002');
    assert.equal(second!.employer, 'Harbor & Pine GmbH');
    assert.match(second!.description, /^Harbor & Pine runs a booking site/);

    assert.equal(thin, 1);
    assert.match(third!.description, /^Test the invoicing service end to end\.\n\nOnly this much came with the row/);
    // "2 days ago" is not a date: the row takes the time of the read.
    assert.equal(third!.postedAt, NOW);
  });

  it('flat rows: a numeric id, the arrangement as a hint, pay written as the row gives it', () => {
    const { jobs } = jobsOf('shape-flat-work-type.json');
    assert.deepEqual(jobs.map((j) => j.externalId), ['7200000011', '7200000012', '7200000013']);
    assert.deepEqual(jobs.map((j) => j.locationHints), [{ workplace: 'HYBRID' }, { workplace: 'ONSITE' }, { workplace: 'REMOTE' }]);
    assert.match(jobs[0]!.description, /^Salary: PLN 22,000 - 28,000 per month\.\n\nAbout the role\n\nQuiet River Systems hosts/);
    assert.match(jobs[1]!.description, /^Lantern Freight moves refrigerated goods/);
  });

  it('nested place and pay: the country as a hint and in the text, the range with its currency and period, a closed row left out', () => {
    const { jobs, dropped } = jobsOf('shape-nested-pay.json');
    assert.equal(dropped.closed, 1);
    assert.equal(jobs.length, 2);
    assert.equal(jobs[0]!.externalId, 'a1b2c3d4e5f60001');
    assert.equal(jobs[0]!.location, 'Austin, TX, United States');
    assert.deepEqual(jobs[0]!.locationHints, { countries: ['US'], workplace: 'REMOTE' });
    assert.match(jobs[0]!.description, /^Salary: 110000-135000 USD \(year\)\.\n\nCopper Kettle Software writes/);
    // `isRemote: false` says nothing about the arrangement.
    assert.deepEqual(jobs[1]!.locationHints, { countries: ['US'] });
    assert.match(jobs[1]!.description, /^Salary: 52\.5-60 USD \(hour\)\./);
    assert.equal(jobs[1]!.url, 'https://board.example/viewjob?jk=a1b2c3d4e5f60002');
  });

  it('everything nested: the employer’s name, the HTML text, an epoch date, a place built from its parts', () => {
    const { jobs, thin } = jobsOf('shape-nested-everything.json');
    assert.equal(jobs.length, 3);
    assert.equal(jobs[0]!.employer, 'Blue Heron Energy');
    assert.equal(jobs[0]!.url, 'https://board.example/rc/clk?jk=f00d000000000001');
    assert.equal(jobs[0]!.location, 'Aarhus, Denmark');
    assert.deepEqual(jobs[0]!.locationHints, { countries: ['DK'] });
    assert.equal(jobs[0]!.postedAt.getTime(), 1759132800000);
    assert.match(jobs[0]!.description, /^Salary: 620000-700000 DKK \(year\)\.\n\nBlue Heron Energy runs forty small wind farms/);
    assert.match(jobs[1]!.description, /its customers' projects/);
    assert.equal(jobs[1]!.employer, 'Maple & Thread');
    // An empty HTML field is no text; the row keeps what its mapped column holds and says it is thin.
    assert.equal(thin, 1);
    assert.match(jobs[2]!.description, /^Salary: 55000 DKK \(month\)\.\n\nNo description came with this row/);
  });

  it('the user’s spreadsheet: quoted cells, a row with no date, a row with no title', () => {
    const { jobs, dropped, thin } = jobsOf('user-columns.csv');
    assert.equal(dropped['no-title'], 1);
    assert.deepEqual(jobs.map((j) => j.title), ['Backend Developer, Payments', 'Mobile Developer', 'Office Manager']);
    assert.equal(jobs[0]!.employer, 'Fennel Works');
    assert.equal(jobs[0]!.location, 'Lisbon, Portugal');
    assert.match(jobs[0]!.description, /^Salary: EUR 60000-75000 a year\.\n\nFennel Works settles card payments/);
    assert.match(jobs[0]!.description, /"close enough" is a bug here\./);
    assert.equal(jobs[0]!.postedAt.toISOString(), '2026-09-25T00:00:00.000Z');
    assert.equal(jobs[2]!.postedAt, NOW);
    assert.equal(thin, 1);
    // No id column: the link is the identity, and the same link is the same row.
    assert.equal(jobs[0]!.externalId.length, 16);
    assert.notEqual(jobs[0]!.externalId, jobs[1]!.externalId);
  });
});

describe('mapRows: hostile rows', () => {
  const rows = fixture('hostile.json');
  const detected = detectMapping(rows, NOW).mapping;

  it('drops a title that is not text, a row of people only, and a row nothing identifies', () => {
    const { jobs, dropped } = mapRows(rows, detected, 1, NOW);
    assert.deepEqual(dropped, { closed: 0, 'no-title': 2, 'no-identity': 1 });
    assert.deepEqual(jobs.map((j) => j.externalId), ['h2', 'h3']);
  });

  it('keeps no link that is not http(s)', () => {
    const { jobs } = mapRows(rows, detected, 1, NOW);
    assert.equal(jobs[0]!.url, '');
    assert.doesNotMatch(JSON.stringify(jobs), /javascript:|data:text/);
  });

  it('takes the time of the read for a date in words', () => {
    assert.equal(mapRows(rows, detected, 1, NOW).jobs[1]!.postedAt, NOW);
  });

  // #396: a folder's file has a time of its own, which an undated row takes — and which a stated date is never held against.
  it('gives an undated row the date it is handed, and still holds a stated one against the clock', () => {
    const fileTime = new Date('2026-08-01T00:00:00Z');
    const dated = [{ title: 'A', url: 'https://rows.example/a', posted: '2026-09-25' }, { title: 'B', url: 'https://rows.example/b' }, { title: 'C', url: 'https://rows.example/c', posted: '2031-01-01' }];
    const mapping = { ...detectMapping(dated, NOW).mapping, postedAt: 'posted' };
    assert.deepEqual(mapRows(dated, mapping, 1, NOW, fileTime).jobs.map((j) => j.postedAt.toISOString().slice(0, 10)), ['2026-09-25', '2026-08-01', '2026-08-01']);
  });

  // #379: the import's time, or the file's, is not when a posting was published, and the row says so.
  it('marks the rows that state no date, whatever date they were handed', () => {
    const fileTime = new Date('2026-08-01T00:00:00Z');
    const dated = [{ title: 'A', url: 'https://rows.example/a', posted: '2026-09-25' }, { title: 'B', url: 'https://rows.example/b' }, { title: 'C', url: 'https://rows.example/c', posted: '2031-01-01' }];
    const mapping = { ...detectMapping(dated, NOW).mapping, postedAt: 'posted' };
    // A stated date; none; one ahead of the clock, which is none.
    assert.deepEqual(mapRows(dated, mapping, 1, NOW, fileTime).jobs.map((j) => j.undated === true), [false, true, true]);
    assert.deepEqual(mapRows(dated, mapping, 1, NOW).jobs.map((j) => j.undated === true), [false, true, true]);
    // A dated row carries no mark at all, as every job did before.
    assert.equal('undated' in mapRows(dated, mapping, 1, NOW).jobs[0]!, false);
    // No date column: every row.
    assert.deepEqual(mapRows(dated, { ...mapping, postedAt: null }, 1, NOW).jobs.map((j) => j.undated), [true, true, true]);
  });

  // #395: what tells a posting that holds a list from a wrapper around rows, and a stats file from a posting.
  it('postingFields: counts what of a posting an object names, and nothing without a title', () => {
    assert.equal(postingFields({ '@type': 'JobPosting', title: 'Backend Developer', url: 'https://jobs.example/1', description: 'x', hiringOrganization: { name: 'Acme' }, datePosted: '2026-10-01', jobLocation: [] }), 6);
    assert.equal(postingFields({ 'Job Title': 'Backend Developer', link: 'https://jobs.example/1' }), 2);
    assert.equal(postingFields({ '@type': 'Place', name: 'Lisbon office', address: { addressLocality: 'Lisbon' } }), 2);
    assert.equal(postingFields({ '@type': 'Place', address: { addressLocality: 'Lisbon' } }), 0);
    assert.equal(postingFields({ startedAt: '2026-10-06T10:00:00Z', pages: 14, rowsWritten: 2, errors: 0 }), 0);
    assert.equal(postingFields({ name: 'run-12', rows: 5 }), 1);
    // A field that is there and empty is not there.
    assert.equal(postingFields({ title: 'Backend Developer', url: '', description: null }), 1);
  });

  it('findJobRows: a posting saved as JSON, with its places and its company inside, is one row that maps', () => {
    const body = JSON.stringify({
      '@type': 'JobPosting',
      title: 'Backend Developer',
      url: 'https://jobs.example/1',
      description: 'You will own the payments ledger.',
      hiringOrganization: { '@type': 'Organization', name: 'Fennel Works' },
      jobLocation: [{ '@type': 'Place', address: { addressLocality: 'Lisbon', addressCountry: 'PT' } }, { '@type': 'Place', address: { addressLocality: 'Porto', addressCountry: 'PT' } }],
    });
    const found = findJobRows(body);
    assert.ok(found.ok);
    const { jobs } = mapRows(found.rows, detectMapping(found.rows, NOW).mapping, 1, NOW);
    assert.deepEqual(jobs.map((j) => [j.title, j.employer, j.url]), [['Backend Developer', 'Fennel Works', 'https://jobs.example/1']]);
  });

  it('fileDate: a file’s time is a date unless it is ahead of the clock or before any posting', () => {
    const past = Date.UTC(2026, 7, 1);
    assert.equal(fileDate(past, NOW).getTime(), past);
    assert.equal(fileDate(NOW.getTime() + 60_000, NOW), NOW);
    assert.equal(fileDate(Date.UTC(1980, 0, 1), NOW), NOW);
    assert.equal(fileDate(NOW.getTime(), NOW).getTime(), NOW.getTime());
  });

  it('keeps nothing of a person even when their columns sit beside a real posting', () => {
    const row = { ...rows[3]!, id: 'p1', title: 'A real title', url: 'https://rows.example/p1' };
    const mapped = mapRow(row, detectMapping([row], NOW).mapping, 1, NOW);
    assert.ok('job' in mapped);
    assert.doesNotMatch(JSON.stringify(mapped), /Only A Person|person@rows\.example|555 0101|people\/1/);
  });

  it('caps a 2 MB text, a title that runs on and an id no index should hold', () => {
    const huge = { id: 'i'.repeat(500), title: `Title ${'t'.repeat(1000)}`, url: 'https://rows.example/big', description: 'word '.repeat(400_000) };
    const mapped = mapRow(huge, detectMapping([huge], NOW).mapping, 1, NOW);
    assert.ok('job' in mapped);
    assert.equal(mapped.job.title.length, 200);
    assert.equal(mapped.job.externalId.length, 16);
    assert.ok(mapped.job.description.length <= 60_000);
    assert.ok(mapped.job.description.length > 59_000);
  });

  it('does not read a field through the prototype', () => {
    const mapped = mapRow({ title: 'a', url: 'https://rows.example/a' }, mapping({ title: 'title', url: 'url', employer: 'constructor.name', id: '__proto__' }), 1, NOW);
    assert.ok('job' in mapped);
    assert.equal(mapped.job.employer, null);
    assert.equal(mapped.job.externalId.length, 16);
  });
});

describe('mapRow: which link is the job’s', () => {
  const only = mapping({ title: 'title', url: 'url', applyUrl: 'applyUrl' });
  const link = (row: Row): string => {
    const mapped = mapRow({ title: 'a', ...row }, only, 1, NOW);
    if (!('job' in mapped)) throw new Error(mapped.dropped);
    return mapped.job.url;
  };
  const blocked = `https://www.${BLOCKED_POSTING_HOSTS[0]}/apply/1`;

  it('the apply link, when the row has one on a host of its own', () => {
    assert.equal(link({ url: 'https://rows.example/1', applyUrl: 'https://apply.example/1' }), 'https://apply.example/1');
  });

  it('the listing link, when the apply link leads back into a host that is never read', () => {
    assert.equal(link({ url: 'https://rows.example/1', applyUrl: blocked }), 'https://rows.example/1');
  });

  it('whichever exists, when only one does', () => {
    assert.equal(link({ url: 'https://rows.example/1' }), 'https://rows.example/1');
    assert.equal(link({ applyUrl: blocked }), blocked);
  });

  it('identifies the row by its listing link, tracking parameters aside', () => {
    const id = (row: Row): string => {
      const mapped = mapRow({ title: 'a', ...row }, only, 1, NOW);
      if (!('job' in mapped)) throw new Error(mapped.dropped);
      return mapped.job.externalId;
    };
    assert.equal(id({ url: 'https://rows.example/1?utm_source=x', applyUrl: 'https://apply.example/1' }), id({ url: 'https://rows.example/1' }));
  });
});

describe('mapRows: repeats', () => {
  it('keeps the first row of an id and counts the rest', () => {
    const rows = [
      { id: 1, title: 'a' },
      { id: 1, title: 'a again' },
      { id: 2, title: 'b' },
    ];
    const { jobs, repeated } = mapRows(rows, mapping({ title: 'title', id: 'id' }), 1, NOW);
    assert.deepEqual(jobs.map((j) => j.title), ['a', 'b']);
    assert.equal(repeated, 1);
  });
});

describe('mapRow: the place', () => {
  const place = mapping({ title: 'title', id: 'id', location: 'city', country: 'country', workplace: 'remote' });
  const job = (row: Row) => {
    const mapped = mapRow({ id: 1, title: 'a', ...row }, place, 1, NOW);
    if (!('job' in mapped)) throw new Error(mapped.dropped);
    return mapped.job;
  };

  it('adds a country from its own column to the text, once', () => {
    assert.equal(job({ city: 'Berlin', country: 'DE' }).location, 'Berlin, Germany');
    assert.equal(job({ city: 'Berlin, Germany', country: 'Germany' }).location, 'Berlin, Germany');
    assert.equal(job({ country: 'Poland' }).location, 'Poland');
    assert.deepEqual(job({ city: 'Berlin', country: 'DE' }).locationHints, { countries: ['DE'] });
  });

  it('leaves a country it does not know out of the hints', () => {
    assert.equal(job({ city: 'Springfield', country: 'Elsewhere' }).locationHints, undefined);
  });

  it('reads the arrangement from a yes, a word or a sentence, and nothing from a no', () => {
    assert.equal(job({ remote: 'yes' }).locationHints?.workplace, 'REMOTE');
    assert.equal(job({ remote: 'Fully remote' }).locationHints?.workplace, 'REMOTE');
    assert.equal(job({ remote: 'hybrid, two days' }).locationHints?.workplace, 'HYBRID');
    assert.equal(job({ remote: 'no' }).locationHints, undefined);
    assert.equal(job({ remote: 'Full-time' }).locationHints, undefined);
  });
});

describe('mapRow: the text', () => {
  const only = mapping({ title: 'title', id: 'id', description: 'text' });
  const text = (value: unknown): string => {
    const mapped = mapRow({ id: 1, title: 'a', text: value }, only, 1, NOW);
    if (!('job' in mapped)) throw new Error(mapped.dropped);
    return mapped.job.description;
  };
  const long = 'A plain sentence about the role that goes on. '.repeat(6).trim();

  it('leaves plain text as it is: a comparison sign is not markup', () => {
    assert.equal(text(`${long}\n\nSalary < 100k, team size > 5.`), `${long}\n\nSalary < 100k, team size > 5.`);
  });

  it('strips markup, written out or escaped, and decodes entities in plain text', () => {
    assert.equal(text(`<p>${long}</p><p>Second paragraph.</p>`), `${long}\n\nSecond paragraph.`);
    assert.equal(text(`&lt;p&gt;${long}&lt;/p&gt;&lt;p&gt;Second paragraph.&lt;/p&gt;`), `${long}\n\nSecond paragraph.`);
    assert.equal(text(`${long} R&amp;D`), `${long} R&D`);
  });
});

describe('readDate', () => {
  const iso = (value: unknown): string | null => readDate(value, NOW)?.toISOString() ?? null;

  it('reads ISO dates, month names with a year, and epochs in seconds or milliseconds', () => {
    assert.equal(iso('2026-09-28'), '2026-09-28T00:00:00.000Z');
    // A time with no zone is read as UTC, on every machine alike.
    assert.equal(iso('2026-09-28 14:30'), '2026-09-28T14:30:00.000Z');
    assert.equal(iso('2026-09-28T14:30:15'), '2026-09-28T14:30:15.000Z');
    assert.equal(iso('Sep 28, 2026'), '2026-09-28T00:00:00.000Z');
    assert.equal(iso('28 September 2026 14:30'), '2026-09-28T14:30:00.000Z');
    assert.equal(iso('2026-09-28T14:30:00+02:00'), '2026-09-28T12:30:00.000Z');
    assert.equal(iso('Mon, 28 Sep 2026 10:00:00 GMT'), '2026-09-28T10:00:00.000Z');
    assert.equal(iso(1759132800), '2025-09-29T08:00:00.000Z');
    assert.equal(iso(1759132800000), '2025-09-29T08:00:00.000Z');
    assert.equal(iso('1759132800000'), '2025-09-29T08:00:00.000Z');
  });

  it('reads a zone written after a space, as a database prints it (#403)', () => {
    assert.equal(iso('2026-09-28 10:00:00 +02:00'), '2026-09-28T08:00:00.000Z');
    assert.equal(iso('2026-09-28 10:00 +0200'), '2026-09-28T08:00:00.000Z');
    assert.equal(iso('2026-09-28 10:00:00 Z'), '2026-09-28T10:00:00.000Z');
    assert.equal(iso('2026-09-28T10:00:00.250 -05:00'), '2026-09-28T15:00:00.250Z');
  });

  it('reads a written date only when it is a date and nothing else (#403)', () => {
    assert.equal(iso('May 5, 2026'), '2026-05-05T00:00:00.000Z');
    assert.equal(iso('5 May 2026'), '2026-05-05T00:00:00.000Z');
    assert.equal(iso('May 5th, 2026'), '2026-05-05T00:00:00.000Z');
    assert.equal(iso('Tuesday, 5 May 2026 at 10:00 UTC'), '2026-05-05T10:00:00.000Z');
    // A month's name and a year inside a sentence: Date.parse read the first as 1 May 2026.
    for (const value of ['You may apply 2026', 'Positions may close in 2026', 'March of progress 2025', 'Open until Dec 2026', 'Posted in March 2026 by the team']) {
      assert.equal(iso(value), null, value);
    }
  });

  it('refuses words, a month with no year, a day/month order it would have to guess, and dates out of range', () => {
    for (const value of ['2 days ago', 'yesterday', 'March 5', '05/06/2026', '5.6.2026', 'soon', '', null, 42, true, '1998-01-01', '2031-01-01', 'decade 2020', 'marching on in 2024', `2026-09-28 ${'x'.repeat(100)}`]) {
      assert.equal(iso(value), null, String(value));
    }
  });
});

describe('a stored mapping', () => {
  it('reads an empty select as "not in this source" and fills a field the form left out', () => {
    const parsed = MappingSchema.parse({ title: 'Position', url: 'Job link', employer: '', location: '   ' });
    assert.equal(parsed.title, 'Position');
    assert.equal(parsed.employer, null);
    assert.equal(parsed.location, null);
    // A key is the column's name exactly as the file writes it, blanks included.
    assert.equal(MappingSchema.parse({ title: ' Title ' }).title, ' Title ');
    assert.equal(parsed.closed, null);
    assert.deepEqual(Object.keys(parsed).sort(), [...MAPPING_FIELDS].sort());
  });

  it('comes back from the row as it was stored, and as null when it is not one', () => {
    const stored = { holds: 'rows', mapping: mapping({ title: 'title', url: 'url' }), include: 'jobs-*.json', alerts: 'off' };
    assert.deepEqual(readSourceConfig(JSON.parse(JSON.stringify(stored))), stored);
    // A config stored before `holds` and `alerts` existed is a tool's rows that alert, as every folder then was.
    assert.deepEqual(readSourceConfig({ mapping: stored.mapping, include: 'jobs-*.json' }), { ...stored, alerts: 'matches' });
    // An imported file's source has no name filter; one stored before the filter existed reads the same.
    assert.deepEqual(readSourceConfig({ mapping: stored.mapping }), { holds: 'rows', mapping: stored.mapping, include: null, alerts: 'matches' });
    // A folder of saved postings has no mapping, and needs none.
    assert.deepEqual(readSourceConfig({ holds: 'postings', include: '*.pdf' }), { holds: 'postings', mapping: null, include: '*.pdf', alerts: 'matches' });
    assert.equal(readSourceConfig({ holds: 'rows' }), null);
    assert.equal(readSourceConfig({ holds: 'postings', alerts: 'loud' }), null);
  });

  it('a folder set to "No alerts" is quiet for every message, and nothing else is', () => {
    const quiet = { holds: 'postings', mapping: null, include: null, alerts: 'off' };
    assert.equal(alertsOff({ atsType: 'FOLDER', sourceConfig: quiet }), true);
    assert.equal(alertsOff({ atsType: 'FOLDER', sourceConfig: { ...quiet, alerts: 'matches' } }), false);
    // A folder stored before the choice existed alerts, as every folder then did.
    assert.equal(alertsOff({ atsType: 'FOLDER', sourceConfig: { holds: 'postings' } }), false);
    assert.equal(alertsOff({ atsType: 'FOLDER', sourceConfig: null }), false);
    // The switch belongs to folders: no other source offers it.
    assert.equal(alertsOff({ atsType: 'IMPORT', sourceConfig: quiet }), false);
    assert.equal(alertsOff({ atsType: 'GREENHOUSE', sourceConfig: null }), false);
  });

  it('refuses a config that is not one', () => {
    assert.equal(readSourceConfig(null), null);
    assert.equal(readSourceConfig({ mapping: { title: 5 } }), null);
    assert.equal(readSourceConfig('mapping'), null);
  });

  it('fits a file only when every column it names is there, a person’s column never is', () => {
    const columns = columnsOf([{ title: 'a', url: 'https://rows.example/a', recruiterName: 'x' }]);
    assert.equal(mappingFits(mapping({ title: 'title', url: 'url' }), columns), true);
    assert.equal(mappingFits(mapping({ title: 'title', url: 'url', employer: 'company' }), columns), false);
    assert.equal(mappingFits(mapping({ title: 'title', url: 'url', employer: 'recruiterName' }), columns), false);
    assert.equal(mappingFits(mapping({ title: 'title' }), columns), false);
  });

  it('tells a mapping the preview showed from one whose selects were changed since', () => {
    const shown = mapping({ title: 'Position', url: 'Job link', description: 'About the role' });
    // A form posts only the fields it has, in its own order: the same columns are the same mapping.
    assert.equal(sameMapping(shown, MappingSchema.parse({ description: 'About the role', url: 'Job link', title: 'Position', employer: '' })), true);
    assert.equal(sameMapping(shown, mapping({ title: 'Position', url: 'Job link', description: 'Notes' })), false);
    assert.equal(sameMapping(shown, mapping({ title: 'Position', url: 'Job link' })), false);
    assert.equal(sameMapping(shown, { ...shown, location: 'Where' }), false);
  });
});

describe('columns about people, beyond the obvious names', () => {
  it('leaves out who made, owns or is named in a row, and how to reach them', () => {
    const row = Object.fromEntries(
      ['title', 'url', 'owner', 'created_by', 'submittedBy', 'Full Name', 'First name', 'profileUrl', 'picture', 'image', 'Tel', 'Telefon', 'Mobile', 'mobile number', 'Hiring Manager', 'gender', 'date of birth'].map((name) => [name, 'x']),
    );
    assert.deepEqual(columnsOf([row]), ['title', 'url']);
  });

  it('leaves applicant details out of the mapping without hiding job counts or benefits', () => {
    const job = ['title', 'url', 'applicant_count', 'employeeCount', 'candidateRequirements', 'personalDevelopmentBudget'];
    const privateFields = [
      'applicant_name', 'candidate', 'employee_name', 'reviewer', 'interviewer', 'referrer', 'ssn', 'user_id',
      'home_address', 'linkedin_profile', 'resume_url', 'whatsapp', 'telegram', 'skype', 'personal_note',
    ];
    const row = Object.fromEntries([...job, ...privateFields].map((name) => [name, 'x']));
    assert.deepEqual(columnsOf([row]), job);
    assert.deepEqual(columnsOf([{ title: 'Role', candidate: { city: 'X' }, job: { user_id: '1', url: 'x' } }]), ['title', 'job', 'job.url']);
  });

  it('keeps the columns of a job that only sound close', () => {
    const row = Object.fromEntries(['Position', 'postedAt', 'Job Profile', 'description', 'telework', 'employer', 'Experience'].map((name) => [name, 'x']));
    assert.deepEqual(columnsOf([row]), Object.keys(row));
  });

  it('leaves out a column that holds e-mail addresses or phone numbers, whatever it is called', () => {
    const rows = Array.from({ length: 6 }, (_, i) => ({
      Field1: `Role ${i}`,
      Field2: `person${i}@rows.example`,
      Field3: `+380 67 123 45 6${i}`,
      Field4: `720000001${i}`,
      Field5: `2026-09-1${i}`,
    }));
    assert.deepEqual(columnsOf(rows), ['Field1', 'Field4', 'Field5']);
    assert.doesNotMatch(JSON.stringify(detectMapping(rows, NOW).mapping), /Field2|Field3/);
  });
});

describe('mapRow: text a database can hold', () => {
  const only = mapping({ title: 'title', id: 'id', employer: 'company', location: 'place', description: 'text' });
  const job = (row: Row) => {
    const mapped = mapRow(row, only, 1, NOW);
    if (!('job' in mapped)) throw new Error(mapped.dropped);
    return mapped.job;
  };

  it('drops a NUL and other control characters wherever a row carries them', () => {
    const got = job({ id: 'a\u0000b', title: 'Dev\u0000eloper\u0007', company: 'Ac\u0000me', place: 'Ber\u0000lin', text: `line one\u0000\n\tline two ${'x'.repeat(200)}` });
    assert.equal(got.externalId, 'ab');
    assert.equal(got.title, 'Developer');
    assert.equal(got.employer, 'Acme');
    assert.equal(got.location, 'Berlin');
    assert.match(got.description, /^line one\n\tline two x/);
    assert.doesNotMatch(JSON.stringify(got), /\\u0000|\\u0007/);
  });

  it('drops a NUL written as an entity, in markup and in plain text', () => {
    assert.doesNotMatch(job({ id: 1, title: 'a', text: `<p>one&#0;two</p>${'<p>x</p>'.repeat(60)}` }).description, /\u0000/);
    assert.doesNotMatch(job({ id: 1, title: 'a', text: `one&#x0;two ${'x'.repeat(250)}` }).description, /\u0000/);
  });

  it('keeps no half of a character: a lone surrogate goes, and a cap does not cut a pair in two', () => {
    assert.equal(job({ id: 1, title: 'Dev \uD83D oper' }).title, 'Dev oper');
    const capped = job({ id: 1, title: `${'t'.repeat(199)}\u{1F600} and more` }).title;
    assert.equal(capped, 't'.repeat(199));
    assert.equal(job({ id: 1, title: `${'t'.repeat(198)}\u{1F600} and more` }).title, `${'t'.repeat(198)}\u{1F600}`);
  });
});

describe('mapRow: pay as numbers', () => {
  const pay = mapping({ title: 'title', id: 'id', salaryMin: 'min', salaryMax: 'max', salaryCurrency: 'cur', salaryPeriod: 'per' });
  const line = (row: Row): string => {
    const mapped = mapRow({ id: 1, title: 'a', ...row }, pay, 1, NOW);
    if (!('job' in mapped)) throw new Error(mapped.dropped);
    return mapped.job.description.split('\n')[0]!;
  };

  it('reads amounts the way they are written on both sides of the decimal comma', () => {
    assert.equal(line({ min: '65.000', max: '80.000', cur: 'eur', per: 'Jahr / year' }), 'Salary: 65000-80000 EUR (year).');
    assert.equal(line({ min: '65,000', max: '80,000' }), 'Salary: 65000-80000.');
    assert.equal(line({ min: '90 000,00', max: '1.234.567,89' }), 'Salary: 90000-1234567.89.');
    assert.equal(line({ min: '4500,50', max: '4500.75' }), 'Salary: 4500.5-4500.75.');
    assert.equal(line({ min: "120'000" }), 'Salary: 120000.');
    assert.equal(line({ min: '52.5', max: '60', per: 'hourly' }), 'Salary: 52.5-60 (hour).');
  });

  it('takes a number as the number it is, and nothing from a cell that is not one', () => {
    assert.equal(line({ min: 65.125, max: 80000 }), 'Salary: 65.13-80000.');
    assert.equal(line({ min: 'DOE', max: 'competitive' }), 'No description came with this row — the full posting is behind the link.');
    assert.equal(line({ min: 0, max: '-5' }), 'No description came with this row — the full posting is behind the link.');
    // A range in one cell, a rate with its unit, a word of three letters that is no currency: not one amount.
    assert.equal(line({ min: '90-120k' }), 'No description came with this row — the full posting is behind the link.');
    assert.equal(line({ min: '45/hour' }), 'No description came with this row — the full posting is behind the link.');
    assert.equal(line({ min: '90000 net' }), 'No description came with this row — the full posting is behind the link.');
  });

  it('reads pay as people write it: a sign or a code around the digits, k for thousands (#403)', () => {
    // "$" names several currencies: it is kept as written, never turned into a code.
    assert.equal(line({ min: '$90,000', max: '$120,000' }), 'Salary: $90000-$120000.');
    assert.equal(line({ min: '90k', max: '120k' }), 'Salary: 90000-120000.');
    assert.equal(line({ min: '$50k', max: 'DOE' }), 'Salary: $50000.');
    assert.equal(line({ min: '1.5k', max: '2,5K' }), 'Salary: 1500-2500.');
    // A sign only one currency uses, or a code, is that currency.
    assert.equal(line({ min: '€65.000', max: '€80.000' }), 'Salary: 65000-80000 EUR.');
    assert.equal(line({ min: '£45 000' }), 'Salary: 45000 GBP.');
    assert.equal(line({ min: '65000 EUR', max: '80000 EUR', per: 'year' }), 'Salary: 65000-80000 EUR (year).');
    assert.equal(line({ min: 'USD 90k', max: '120k usd' }), 'Salary: 90000-120000 USD.');
    assert.equal(line({ min: '25 000 zł', max: '30 000 zł', per: 'month' }), 'Salary: 25000-30000 PLN (month).');
    assert.equal(line({ min: '1.2m', cur: 'JPY' }), 'Salary: 1200000 JPY.');
    assert.equal(line({ min: '100 MXN' }), 'Salary: 100 MXN.');
    // The currency column wins over what a cell says.
    assert.equal(line({ min: '$90,000', cur: 'cad' }), 'Salary: 90000 CAD.');
  });
});

describe('mapRow: a link is measured as it is stored', () => {
  it('drops a link that grows past the cap once it is written out', () => {
    const only = mapping({ title: 'title', id: 'id', url: 'url' });
    const mapped = mapRow({ id: 1, title: 'a', url: `https://rows.example/${'ї'.repeat(1900)}` }, only, 1, NOW);
    assert.ok('job' in mapped);
    assert.equal(mapped.job.url, '');
  });
});

describe('sampleValue', () => {
  it('shows the first value a column holds, on one line and short', () => {
    const rows = [{ a: '' }, { a: '  first\nvalue  ', b: { city: 'x', contactEmail: 'y' }, c: 'z'.repeat(200) }];
    assert.equal(sampleValue(rows, 'a'), 'first value');
    assert.equal(sampleValue(rows, 'b'), '{ city }');
    assert.equal(sampleValue(rows, 'c').length, 90);
    assert.equal(sampleValue(rows, 'missing'), '');
  });
});

describe('an id column that cannot tell postings apart (#403)', () => {
  const sheet = (ids: readonly unknown[]): Row[] => ids.map((id, i) => ({ ID: id, Title: `Role ${i}`, Link: `https://rows.example/${i}` }));

  it('knows a row number, values that repeat, and a number read inexactly', () => {
    assert.equal(weakId(sheet([1, 2, 3, 4]), 'ID'), 'rows');
    assert.equal(weakId(sheet(['0', '1', '2']), 'ID'), 'rows');
    assert.equal(weakId(sheet(['a7', 'b2', 'a7']), 'ID'), 'repeats');
    // What JSON.parse leaves of 9007199254740993: the digits are gone before the mapper sees the row.
    assert.equal(weakId(sheet([9007199254740992, 12]), 'ID'), 'large');
  });

  it('takes a real id for what it is', () => {
    // A board's own ids rise one by one when three postings went up together; a count starts at 0 or 1.
    assert.equal(weakId(sheet(['4100000001', '4100000002', '4100000003']), 'ID'), null);
    assert.equal(weakId(sheet([7, 8, 9]), 'ID'), null);
    assert.equal(weakId(sheet([1, 2]), 'ID'), null);
    assert.equal(weakId(sheet([3, 1, 2]), 'ID'), null);
    assert.equal(weakId(sheet(['f00d01', 'f00d02', 'beef03']), 'ID'), null);
    // The same digits as text were never rounded.
    assert.equal(weakId(sheet(['9007199254740993', '9007199254740992']), 'ID'), null);
    assert.equal(weakId(sheet([]), 'ID'), null);
  });

  it('detection passes such a column over when a link can tell the rows apart', () => {
    const numbered = detectMapping(sheet([1, 2, 3]), NOW);
    assert.equal(numbered.mapping.id, null);
    assert.equal(numbered.mapping.url, 'Link');
    assert.deepEqual(idNote(sheet([1, 2, 3]), numbered.mapping), { column: 'ID', why: 'rows', used: false });
    // A re-sorted export of the same sheet: each posting keeps the id its link gives it.
    const first = mapRows(sheet([1, 2, 3]), numbered.mapping, 1, NOW).jobs.map((j) => j.externalId);
    const resorted = [{ ID: 1, Title: 'Role 2', Link: 'https://rows.example/2' }, { ID: 2, Title: 'Role 0', Link: 'https://rows.example/0' }];
    assert.deepEqual(mapRows(resorted, numbered.mapping, 1, NOW).jobs.map((j) => j.externalId), [first[2], first[0]]);
    // A real id is kept, and nothing is said.
    const real = detectMapping(sheet(['a7', 'b2', 'c9']), NOW);
    assert.equal(real.mapping.id, 'ID');
    assert.equal(idNote(sheet(['a7', 'b2', 'c9']), real.mapping), null);
  });

  it('keeps the column when nothing else tells the rows apart, and says it is weak', () => {
    const rows = [{ id: 1, title: 'Role a' }, { id: 2, title: 'Role b' }, { id: 3, title: 'Role c' }];
    const { mapping: found } = detectMapping(rows, NOW);
    assert.equal(found.id, 'id');
    assert.deepEqual(idNote(rows, found), { column: 'id', why: 'rows', used: true });
  });

  it('a mapping that names the column still reads ids from it: what a source already stored stays known', () => {
    const kept = mapping({ title: 'Title', id: 'ID', url: 'Link' });
    assert.deepEqual(mapRows(sheet([1, 2, 3]), kept, 1, NOW).jobs.map((j) => j.externalId), ['1', '2', '3']);
    assert.deepEqual(idNote(sheet([1, 2, 3]), kept), { column: 'ID', why: 'rows', used: true });
  });
});

describe('markup in a row (#403)', () => {
  const fields = mapping({ title: 'title', id: 'id', employer: 'company', location: 'place', description: 'text' });
  const read = (row: Row) => {
    const mapped = mapRow({ id: 1, ...row }, fields, 1, NOW);
    if (!('job' in mapped)) throw new Error(mapped.dropped);
    return { ...mapped.job, text: mapped.job.description.replace(/\n\n(?:Only this much|No description)[\s\S]*$/, '') };
  };

  it('a title, a company and a place are stored as words, not as tags', () => {
    const job = read({ title: '<img src=x onerror=alert(1)>Staff Node.js Engineer', company: 'Evil <b>Corp</b>', place: '<span>Lisbon</span>, Portugal' });
    assert.equal(job.title, 'Staff Node.js Engineer');
    assert.equal(job.employer, 'Evil Corp');
    assert.equal(job.location, 'Lisbon, Portugal');
    const escaped = read({ title: 'Ops &amp; Platform Engineer', company: 'R&amp;D Labs', place: { city: '<b>Porto</b>', country: 'Portugal' } });
    assert.equal(escaped.title, 'Ops & Platform Engineer');
    assert.equal(escaped.employer, 'R&D Labs');
    assert.equal(escaped.location, 'Porto, Portugal');
  });

  it('a "<" that is not markup stays in a short field', () => {
    const job = read({ title: 'Engineer, C++ <-> Rust tooling', company: 'A < B Ltd', place: 'Remote' });
    assert.equal(job.title, 'Engineer, C++ <-> Rust tooling');
    assert.equal(job.employer, 'A < B Ltd');
  });

  it('a title that is only markup is no title', () => {
    assert.deepEqual(mapRow({ id: 1, title: '<img src=x>' }, fields, 1, NOW), { dropped: 'no-title' });
  });

  it('plain text with a link keeps its paragraphs', () => {
    const job = read({ title: 'a', text: 'First paragraph about the team.\n\nSecond paragraph, with <a href="https://x.example">one link</a> in it.\n\nThird paragraph.' });
    assert.equal(job.text, 'First paragraph about the team.\n\nSecond paragraph, with one link in it.\n\nThird paragraph.');
  });

  it('escaped inline markup is read as markup, and prose with a "<" is left whole', () => {
    assert.equal(read({ title: 'a', text: 'We use &lt;span&gt;Kubernetes&lt;/span&gt; daily.\n\nSecond paragraph.' }).text, 'We use Kubernetes daily.\n\nSecond paragraph.');
    const prose = 'Salary < 100k is not offered. We compare a<b and c>d in code review.\n\nSecond paragraph.';
    assert.equal(read({ title: 'a', text: prose }).text, prose);
  });

  it('a description made of blocks is still rebuilt from them', () => {
    assert.equal(read({ title: 'a', text: '<p>One.</p>\n<p>Two <b>bold</b>.</p><ul><li>x</li><li>y</li></ul>' }).text, 'One.\n\nTwo bold.\n\n• x\n• y');
  });
});

describe('columns of a job that the people filter used to hide (#403)', () => {
  it('offers a permit to work, a yes/no about who posted, and working in person', () => {
    const row = Object.fromEntries(['title', 'url', 'workAuthorization', 'Work authorisation', 'authorizedCountries', 'isRecruiter', 'is_agency', 'inPersonDays', 'ownership', 'Membership fee', 'personalDevelopmentBudget'].map((name) => [name, 'x']));
    assert.deepEqual(columnsOf([row]), Object.keys(row));
  });

  it('still leaves out who wrote, recruits, manages or is to be contacted', () => {
    const row = Object.fromEntries(['title', 'url', 'author', 'authorName', 'authorEmail', 'recruiter', 'recruiterName', 'Hiring Manager', 'personalEmail', 'contact person', 'owner', 'member', 'isRecruiterEmail'].map((name) => [name, 'x']));
    assert.deepEqual(columnsOf([row]), ['title', 'url']);
  });
});

describe('header names in the interface\'s other languages (#403)', () => {
  const text = 'A long enough description of the role, its team and its stack so that it reads as text and not as a title.';
  const sheet = (head: string[]): Row[] => [
    Object.fromEntries(head.map((h, i) => [h, ['Backend Developer', 'Acme', 'https://rows.example/a', text, 'Lisbon', '2026-10-01'][i]!])),
    Object.fromEntries(head.map((h, i) => [h, ['Data Engineer', 'Acme', 'https://rows.example/b', text, 'Porto', '2026-10-02'][i]!])),
  ];
  for (const [language, head] of [
    ['Ukrainian', ['Посада', 'Компанія', 'Посилання', 'Опис', 'Місто', 'Дата']],
    ['Spanish', ['Puesto', 'Empresa', 'Enlace', 'Descripción', 'Ubicación', 'Fecha']],
    ['French', ['Poste', 'Entreprise', 'Lien', 'Description', 'Lieu', 'Date']],
    ['German', ['Stelle', 'Unternehmen', 'Link', 'Beschreibung', 'Ort', 'Datum']],
    ['Polish', ['Stanowisko', 'Pracodawca', 'Odnośnik', 'Opis stanowiska', 'Miasto', 'Data publikacji']],
    ['Portuguese', ['Vaga', 'Empregador', 'Ligação', 'Descrição', 'Cidade', 'Data de publicação']],
  ] as const) {
    it(`finds every field of a ${language} sheet by its name`, () => {
      const rows = sheet([...head]);
      const { mapping: found, guessed } = detectMapping(rows, NOW);
      assert.deepEqual([found.title, found.employer, found.url, found.description, found.location, found.postedAt], [...head]);
      assert.deepEqual(guessed, []);
      assert.equal(mapRows(rows, found, 1, NOW).jobs.length, 2);
    });
  }

  it('reads a posting written with such names as a posting', () => {
    assert.equal(postingFields({ Посада: 'Backend Developer', Компанія: 'Acme', Посилання: 'https://rows.example/a' }), 3);
  });
});

describe('a posting\'s places (#403)', () => {
  const where = mapping({ title: 'title', id: 'id', location: 'jobLocation' });
  const place = (jobLocation: unknown) => {
    const mapped = mapRow({ id: 1, title: 'a', jobLocation }, where, 1, NOW);
    if (!('job' in mapped)) throw new Error(mapped.dropped);
    return [mapped.job.location, mapped.job.locationHints?.countries ?? null];
  };
  const lisbon = { '@type': 'Place', address: { '@type': 'PostalAddress', addressLocality: 'Lisbon', addressCountry: 'PT' } };
  const porto = { '@type': 'Place', address: { addressLocality: 'Porto', addressRegion: 'Norte', addressCountry: { '@type': 'Country', name: 'Portugal' } } };

  it('reads a schema.org Place: its parts sit one level down, in its address', () => {
    assert.deepEqual(place(lisbon), ['Lisbon, Portugal', ['PT']]);
    assert.deepEqual(place(porto), ['Porto, Norte, Portugal', ['PT']]);
    // The address taken apart says more than the place's own name; an address that is one string is the place.
    assert.deepEqual(place({ name: 'Head office', address: { addressLocality: 'Lisbon' } }), ['Lisbon', null]);
    assert.deepEqual(place({ '@type': 'Place', address: 'Rua Augusta 1, Lisbon' }), ['Rua Augusta 1, Lisbon', null]);
  });

  it('reads a list of places as the posting\'s places, joined', () => {
    assert.deepEqual(place([lisbon, porto]), ['Lisbon, Portugal; Porto, Norte, Portugal', ['PT']]);
    // Two countries are a choice the text keeps, and no single country is claimed.
    assert.deepEqual(place([lisbon, { city: 'Madrid', countryCode: 'ES' }]), ['Lisbon, Portugal; Madrid, Spain', null]);
    assert.deepEqual(place([lisbon, lisbon]), ['Lisbon, Portugal', ['PT']]);
  });

  it('offers a list of places as the location column, and no other list of objects', () => {
    const rows = [{ title: 'Backend Developer', url: 'https://rows.example/a', jobLocation: [lisbon, porto], skills: [{ name: 'Go' }] }];
    assert.deepEqual(columnsOf(rows), ['title', 'url', 'jobLocation']);
    assert.equal(detectMapping(rows, NOW).mapping.location, 'jobLocation');
    assert.equal(sampleValue(rows, 'jobLocation'), 'Lisbon, Portugal; Porto, Norte, Portugal');
  });

  it('a place written the old ways reads as it did', () => {
    assert.deepEqual(place('Berlin, Germany'), ['Berlin, Germany', null]);
    assert.deepEqual(place({ name: 'Berlin', country: 'Germany' }), ['Berlin', ['DE']]);
    assert.deepEqual(place({ city: 'Berlin', region: 'BE', countryCode: 'de' }), ['Berlin, BE, Germany', ['DE']]);
  });
});

describe('a table wider than is offered (#403)', () => {
  it('offers the columns named like a job\'s fields first, whether the rows came from a table or from objects', () => {
    const row = Object.fromEntries([...Array.from({ length: 230 }, (_, i) => [`attr_${i}`, `v${i}`]), ['title', 'Backend Developer'], ['url', 'https://rows.example/a']]);
    const columns = columnsOf([row]);
    assert.equal(columns.length, 200);
    assert.deepEqual(columns.slice(-2), ['title', 'url']);
    assert.equal(detectMapping([row], NOW).mapping.title, 'title');
    const head = Object.keys(row);
    const found = findJobRows(`${head.join(',')}\n${head.map((h) => row[h]).join(',')}`);
    assert.ok(found.ok);
    assert.equal(found.rows[0]!.title, 'Backend Developer');
    assert.equal(Object.keys(found.rows[0]!).length, 200);
  });
});
