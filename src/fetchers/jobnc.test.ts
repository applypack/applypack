import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { mapJobNcRow, parseJobNcListing, type JobNcRow } from './jobnc';

const COMPANY_ID = 3002;
const LISTING = readFileSync(join(__dirname, 'fixtures', 'jobnc-listing.html'), 'utf8');

function rowAt(index: number): JobNcRow {
  const row = parseJobNcListing(LISTING)[index];
  if (!row) throw new Error(`the fixture has no row ${index}`);
  return row;
}

describe('job.nc listing', () => {
  it('reads one row per offer, in the page order', () => {
    assert.deepEqual(
      parseJobNcListing(LISTING).map((r) => r.slug),
      ['electromecanicien-hf-cdd', 'comptable-technique-hf', 'comptable-47'],
    );
  });

  it('reads title, company, place, contract and time off the row', () => {
    const first = rowAt(0);
    assert.equal(first.title, 'Electromécanicien (H/F) - CDD');
    assert.equal(first.company, 'Calédonienne des Eaux');
    assert.equal(first.place, 'NOUMEA');
    assert.equal(first.contract, 'CDD');
    assert.equal(first.postedIso, '2026-12-31T09:06:15+11:00');
    assert.match(first.teaser, /^Titulaire d’un Bac \+2/);
  });

  it('reads a teaser that is a paragraph, not a list', () => {
    assert.equal(rowAt(1).teaser, 'Vous êtes titulaire d’une formation de type Bac+2/3 en Comptabilité...');
  });

  it('returns nothing for a page with no offers', () => {
    assert.deepEqual(parseJobNcListing('<html><body><p>Aucune offre</p></body></html>'), []);
  });
});

describe('job.nc mapper', () => {
  it('maps an offer: link to the offer page, the poster as employer, the stated time', () => {
    const job = mapJobNcRow(rowAt(0), COMPANY_ID);
    assert.equal(job.companyId, COMPANY_ID);
    assert.equal(job.externalId, 'electromecanicien-hf-cdd');
    assert.equal(job.url, 'https://www.job.nc/offres/electromecanicien-hf-cdd');
    assert.equal(job.employer, 'Calédonienne des Eaux');
    assert.equal(job.location, 'NOUMEA');
    assert.equal(job.postedAt.toISOString(), '2026-12-30T22:06:15.000Z');
    assert.equal(job.undated, undefined);
    assert.ok(job.description.startsWith('Hiring company: Calédonienne des Eaux. Contract type: CDD.'));
  });

  it('marks an offer with no stated time as undated', () => {
    const job = mapJobNcRow({ ...rowAt(0), postedIso: null }, COMPANY_ID);
    assert.equal(job.undated, true);
  });

  it('leaves the employer empty when the listing does not name one', () => {
    assert.equal(mapJobNcRow({ ...rowAt(0), company: null }, COMPANY_ID).employer, null);
  });
});
