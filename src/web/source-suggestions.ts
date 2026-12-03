import { prisma } from '../db';
import { getSourceKeys } from '../settings';
import { unlockedSources } from '../source-keys';
import { listActiveProfiles } from '../profiles';
import { isBlankProfile } from '../profile-guards';
import type { Profile } from '@prisma/client';
import { suggestSources, type SourceSuggestion, type SuggestSearch } from '../starter-packs/suggest';

/**
 * The token-driven feeds the running searches call for, with their state on
 * this install — read by /companies, by the wizard's sources step and by the
 * profile-save flash (#148), so all three agree on the list.
 */
export async function currentSuggestions(): Promise<SourceSuggestion[]> {
  const [tracked, profiles, keys] = await Promise.all([
    prisma.company.findMany({ select: { id: true, atsType: true, atsToken: true, active: true } }),
    listActiveProfiles(),
    getSourceKeys(),
  ]);
  const searches = await withIndustries(profiles.filter((p) => !isBlankProfile(p)));
  return suggestSources(searches, tracked, { unlocked: unlockedSources(keys) });
}

/**
 * Each search with the sectors its resume shows — the linked resume's, or
 * every saved resume's while none is linked, since any of them may be picked.
 * A source called for by a sector (Cerulean, ADR 0067) reads them.
 */
export async function withIndustries(profiles: readonly Profile[]): Promise<SuggestSearch[]> {
  const resumes = await prisma.resume.findMany({ where: { hidden: false }, select: { id: true, industries: true } });
  const every = resumes.flatMap((r) => r.industries);
  return profiles.map((p) => ({ ...p, industries: resumes.find((r) => r.id === p.resumeId)?.industries ?? every }));
}

/** The ones a single press would turn on: not tracked yet, or tracked and switched off. */
export function waitingSuggestions(suggestions: readonly SourceSuggestion[]): SourceSuggestion[] {
  return suggestions.filter((s) => s.state !== 'on');
}
