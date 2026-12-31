/** @jsxImportSource hono/jsx */
import type { FC } from 'hono/jsx';
import { adzunaAttribution } from '../../fetchers/adzuna';
import { FRANCE_TRAVAIL_LICENCE_URL } from '../../fetchers/francetravail';
import { t } from '../../i18n/t';
import { safeHref } from '../format';

/*
 * What a vendor's terms make us say next to a listing (ADR 0034). The
 * markup is the wording of the terms, rendered — Adzuna's asks for "Jobs by
 * Adzuna" at least 116 × 23 px, "Jobs" linked to the local domain and
 * "Adzuna" as the logo image, also linked.
 *
 * That wording is the vendor's and is never translated (`translate="no"`);
 * only our own labels around it come from the catalog (ADR 0061).
 */

export const CeruleanLink: FC<{ url: string; class?: string }> = ({ url, class: cls }) => {
  if (!safeHref(url)) return <span translate="no">Cerulean</span>;
  return <a href={url} target="_blank" rel="noopener" translate="no" class={`text-meta text-ink-muted underline ${cls ?? ''}`}>Cerulean</a>;
};

/** Where the "via" label names an aggregator, Cerulean asks for a link to the original listing. */
export const ListingSource: FC<{ source: { name: string; atsType: string }; url: string }> = ({ source, url }) =>
  source.atsType === 'CERULEAN' ? <CeruleanLink url={url} /> : <span translate="no">{source.name}</span>;

export const AdzunaLabel: FC<{ market: string; class?: string }> = ({ market, class: cls }) => {
  const a = adzunaAttribution(market);
  return (
    // The tooltip is ours and translated; the words are the vendor's and are not.
    <span class={`inline-flex items-center gap-1 text-meta text-ink-muted ${cls ?? ''}`} title={t('job.attribution.adzunaTitle')}>
      <a href={a.url} target="_blank" rel="noopener" class="hover:underline" translate="no">
        Jobs
      </a>
      <span translate="no">by</span>
      <a href={a.url} target="_blank" rel="noopener" class="inline-flex items-center">
        <img src={a.logo} alt="Adzuna" width="116" height="31" loading="lazy" class="h-[23px] w-auto" />
      </a>
    </span>
  );
};

/**
 * France Travail's licence, art. 4: the source, the board's last update and
 * a link to the licence, wherever an offer is shown.
 */
export const FranceTravailLine: FC<{ updatedAt: Date | null; class?: string }> = ({ updatedAt, class: cls }) => (
  <span class={`inline-flex flex-wrap items-center gap-1 text-meta text-ink-muted ${cls ?? ''}`}>
    <span translate="no">Source: France Travail{updatedAt ? ` · updated ${updatedAt.toISOString().slice(0, 10)}` : ''}</span>
    <span>·</span>
    <a href={FRANCE_TRAVAIL_LICENCE_URL} target="_blank" rel="noopener" class="hover:underline">
      {t('job.attribution.licence')}
    </a>
    <span>·</span>
    <a href="https://github.com/applypack/applypack/blob/main/docs/france-travail-reuse.md" target="_blank" rel="noopener" class="hover:underline">
      {t('job.attribution.howReused')}
    </a>
  </span>
);

/** The offer as the board sent it, every field (licence art. 5.3) — a generic tree, nothing picked or dropped. */
export const JsonTree: FC<{ value: unknown; depth?: number }> = ({ value, depth = 0 }) => {
  if (value === null || value === undefined) return <span class="text-ink-faint">—</span>;
  if (Array.isArray(value)) {
    if (value.length === 0) return <span class="text-ink-faint">[]</span>;
    return (
      <ol class="ml-3 list-decimal space-y-1">
        {value.map((v) => (
          <li>
            <JsonTree value={v} depth={depth + 1} />
          </li>
        ))}
      </ol>
    );
  }
  if (typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>);
    if (entries.length === 0) return <span class="text-ink-faint">{'{}'}</span>;
    return (
      <dl class={`${depth > 0 ? 'ml-3 ' : ''}space-y-1`}>
        {entries.map(([k, v]) => (
          <div class="grid gap-x-3 sm:grid-cols-[minmax(8rem,14rem)_1fr]">
            <dt class="font-mono text-meta text-ink-faint">{k}</dt>
            <dd class="min-w-0 break-words text-sm">
              <JsonTree value={v} depth={depth + 1} />
            </dd>
          </div>
        ))}
      </dl>
    );
  }
  return <span class="whitespace-pre-wrap">{String(value)}</span>;
};

/**
 * Where a posting in a message came from, when the message owes a line about
 * it: the person's own folder and file, or what a vendor's terms ask for. The
 * alert, the held list and the daily recap all ask here — the recap and the
 * held list used to drop "From your folder" (#391).
 */
export function sourceLine(
  sourceFile: string | null | undefined,
  sourceName: string,
  source: { atsType: string; atsToken: string } | undefined,
): string | null {
  if (sourceFile) return `From your folder: ${sourceName} / ${sourceFile}`;
  return source ? attributionLine(source.atsType, source.atsToken) : null;
}

/**
 * The boards whose API terms ask to be named as the source wherever a listing
 * is shown, by the name each gives itself (read 2026-12-31). The other half of
 * what they ask, a link back, is the posting's own link: each gives its own page.
 */
const CREDITED_BOARDS: Readonly<Record<string, string>> = {
  ARBEITNOW: 'Arbeitnow',
  CERULEAN: 'Cerulean',
  FOURDAYWEEK: '4 Day Week',
  HIMALAYAS: 'Himalayas',
  JOBICY: 'Jobicy',
  REMOTEOK: 'Remote OK',
  REMOTIVE: 'Remotive',
};

/** The plain-text form for a Telegram or Discord line, where an image cannot go. */
function attributionLine(atsType: string, atsToken: string): string | null {
  const board = CREDITED_BOARDS[atsType];
  if (board) return `Source: ${board}`;
  if (atsType === 'FRANCETRAVAIL') return `Source: France Travail — licence: ${FRANCE_TRAVAIL_LICENCE_URL}`;
  if (atsType !== 'ADZUNA') return null;
  try {
    return `Jobs by Adzuna — ${adzunaAttribution(atsToken).url}`;
  } catch {
    return 'Jobs by Adzuna';
  }
}
