import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { JobStatus } from '@prisma/client';
import { employerKey } from '../employer';
import { mapFranceTravailOffer } from '../fetchers/francetravail';
import {
  LICENCE_MAX_AGE_MS,
  anonymisedOffer,
  dueBefore,
  expiredBefore,
  holdsOfferText,
  planExpiry,
  planSync,
  refreshedOffer,
  unverifiedSince,
} from './france-travail-sync';

const NOTHING = { screenings: 0, practiceAnswers: 0, realQuestions: 0 };

describe('planSync', () => {
  const stored = [
    { id: 1, externalId: 'A', status: JobStatus.NEW, pipelineStage: null, _count: NOTHING },
    { id: 2, externalId: 'B', status: JobStatus.ALERTED, pipelineStage: null, _count: NOTHING },
    { id: 3, externalId: 'C', status: JobStatus.APPLIED, pipelineStage: null, _count: NOTHING },
    { id: 4, externalId: 'D', status: JobStatus.DISMISSED, pipelineStage: 'applied', _count: NOTHING },
    { id: 5, externalId: 'E', status: JobStatus.SAVED, pipelineStage: null, _count: NOTHING },
    { id: 6, externalId: 'F', status: JobStatus.DISMISSED, pipelineStage: null, _count: NOTHING },
  ];

  it('deletes a withdrawn offer unless it is the user\'s own record, which it anonymises', () => {
    const plan = planSync(stored, new Set(['A', 'B', 'C', 'D', 'E', 'F']));
    assert.deepEqual(plan.map((p) => [p.id, p.action]), [
      [1, 'delete'],
      [2, 'delete'],
      [3, 'anonymise'],
      [4, 'anonymise'],
      [5, 'anonymise'],
      [6, 'delete'],
    ]);
  });

  it('anonymises an offer a screening stands on, whatever its status (#833)', () => {
    const screened = { id: 7, externalId: 'G', status: JobStatus.DISMISSED, pipelineStage: null, _count: { ...NOTHING, screenings: 1 } };
    assert.deepEqual(planSync([screened], new Set(['G'])), [{ action: 'anonymise', id: 7 }]);
  });

  it('anonymises an offer the person practised for, or wrote down questions of', () => {
    const job = { id: 8, externalId: 'H', status: JobStatus.NEW, pipelineStage: null };
    for (const own of [{ practiceAnswers: 1 }, { realQuestions: 1 }]) {
      assert.deepEqual(planSync([{ ...job, _count: { ...NOTHING, ...own } }], new Set(['H'])), [{ action: 'anonymise', id: 8 }]);
    }
  });

  it('keeps everything the board still lists', () => {
    assert.deepEqual(planSync(stored, new Set(['B'])).map((p) => p.action), ['keep', 'delete', 'keep', 'keep', 'keep', 'keep']);
  });
});

describe('anonymisedOffer', () => {
  it('leaves nothing art. 7 names: no employer, contact, description, offer URL or commune', () => {
    const data = anonymisedOffer(new Date('2026-09-05T03:00:00Z'));
    assert.match(String(data.description), /^This offer was withdrawn from France Travail on 2026-09-05\./);
    // The offer's own text, kept aside when the description was refreshed from the company's page.
    assert.equal(data.descriptionOriginal, null);
    assert.equal(data.employer, null);
    assert.equal(data.employerKey, null);
    assert.equal(data.alertHeldAt, null);
    assert.equal(data.location, 'France');
    assert.equal(data.url, 'https://www.francetravail.fr/');
    assert.equal(data.sourceUpdatedAt, null);
    assert.equal(data.salaryMin, null);
    assert.deepEqual(data.regions, []);
    assert.equal(data.sourceCheckedAt instanceof Date, true);
  });

  it('is due after a day', () => {
    assert.equal(dueBefore(new Date('2026-09-05T03:00:00Z')).toISOString(), '2026-09-04T03:00:00.000Z');
  });
});

describe('holdsOfferText', () => {
  const offer = 'Hiring company: Exemple SAS\n\nVous concevez des services Node.js et PostgreSQL pour nos clients. Vous travaillez avec une équipe de six personnes à Lyon.';
  const edited = new Date('2026-12-01T10:00:00Z');

  it('is the offer\'s while nobody touched it, whatever the job holds now', () => {
    assert.equal(holdsOfferText({ postingText: offer, postingUpdatedAt: null }, 'This offer was withdrawn from France Travail on 2026-09-05.'), true);
  });

  it('is still the offer\'s after a small edit', () => {
    assert.equal(holdsOfferText({ postingText: `${offer.replace('six', 'huit')}\nTélétravail possible deux jours.`, postingUpdatedAt: edited }, offer), true);
  });

  it('is the person\'s own when they wrote it, for the same role too', () => {
    const own = 'Nous cherchons un développeur Node.js et PostgreSQL à Lyon. Trois ans d\'expérience, français courant, astreinte une semaine sur six.';
    assert.equal(holdsOfferText({ postingText: own, postingUpdatedAt: edited }, offer), false);
    assert.equal(holdsOfferText({ postingText: own, postingUpdatedAt: edited }, ''), false);
  });
});

describe('refreshedOffer', () => {
  it('brings the employer back with the text, for an offer the board lists again', () => {
    const offer = mapFranceTravailOffer({ id: 'A', intitule: 'Développeur', entreprise: { nom: 'Société Exemple SAS' } }, 1);
    const data = refreshedOffer(offer);
    assert.equal(data.employer, 'Société Exemple SAS');
    assert.equal(data.employerKey, employerKey('Société Exemple SAS'));
  });

  it('names nobody when the offer does not', () => {
    const data = refreshedOffer(mapFranceTravailOffer({ id: 'A', intitule: 'Développeur' }, 1));
    assert.equal(data.employer, null);
    assert.equal(data.employerKey, null);
  });
});

describe('planExpiry', () => {
  const stored = [
    { id: 1, externalId: 'A', status: JobStatus.NEW, pipelineStage: null, _count: NOTHING },
    { id: 2, externalId: 'B', status: JobStatus.APPLIED, pipelineStage: null, _count: NOTHING },
    { id: 3, externalId: 'C', status: JobStatus.DISMISSED, pipelineStage: 'screening', _count: NOTHING },
  ];

  it('withdraws every offer it is given — the deadline decided, not the board', () => {
    assert.deepEqual(planExpiry(stored).map((p) => p.action), ['delete', 'anonymise', 'anonymise']);
  });

  it('withdraws nothing when nothing is past the deadline', () => {
    assert.deepEqual(planExpiry([]), []);
  });
});

describe('the licence deadlines', () => {
  const now = new Date('2026-09-05T03:00:00Z');

  it('expires two days after the last check', () => {
    assert.equal(expiredBefore(now).toISOString(), '2026-09-03T03:00:00.000Z');
  });

  // Grace, never permission: an offer must be asked about before it can be
  // withdrawn unasked. Swap the two constants and every stored offer would
  // be deleted on the tick after it arrived.
  it('always asks before it expires', () => {
    assert.ok(expiredBefore(now).getTime() < dueBefore(now).getTime());
    assert.ok(LICENCE_MAX_AGE_MS > 24 * 60 * 60 * 1000);
  });
});

describe('unverifiedSince', () => {
  const before = new Date('2026-09-04T03:00:00Z');

  it('judges a never-checked row by when it arrived, so a fresh offer is neither due nor expired', () => {
    assert.deepEqual(unverifiedSince(before), {
      OR: [{ sourceCheckedAt: { lt: before } }, { sourceCheckedAt: null, fetchedAt: { lt: before } }],
    });
  });
});
