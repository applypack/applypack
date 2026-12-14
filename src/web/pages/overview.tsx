/** @jsxImportSource hono/jsx */
import type { Child, FC } from 'hono/jsx';
import type { CronRunStatus } from '@prisma/client';
import { Layout } from '../layout';
import { CeruleanLink } from './attribution';
import { companyOnPage } from '../../employer';
import {
  CompanyName,
  Avatar,
  Badge,
  Button,
  Card,
  CardHeader,
  CardLink,
  Empty,
  FitBadge,
  Flash,
  IconTile,
  Notice,
  PageHeader,
  MarkIcon,
  SectionTitle,
  StatCard,
  StatusBadge,
  TONE_FILL,
  Tag,
  When,
} from '../ui';
import { Icon, type IconName } from '../icons';
import type { FlashMessage } from '../flash';
import type { FetchRun } from '../fetch-runs';
import type { HeldLine } from '../held-line';
import type { NextThing } from '../next-things';
import type { SetupLeftRow } from '../setup-left';
import { jobHref } from '../job-tabs';
import type { ReadyPack } from '../../pack/store';
import { KPI_STATUSES, overviewHref, type KpiStatus } from '../overview-numbers';
import type { OverviewStats } from '../overview-stats';
import { placeLine } from '../place-line';
import { techLabel, techLabels } from '../tech-label';
import type { WorkplaceCode } from '../../location';
import { FetchNowButton } from './fetch-run';
import { MatchesChart } from './matches-chart';
import {
  formatDate,
  formatDateShort,
  formatDuration,
  formatRelative,
  formatStamp,
  formatTime,
  statusLabel,
  statusTone,
} from '../format';
import type { Tone } from '../format';
import { formatNumber } from '../../i18n/format';
import { t } from '../../i18n/t';
import { tRich } from '../rich';
import { runName, unscoredRun } from '../runs-summary';
import { UnscoredNotice } from './unscored-notice';
import type { UnscoredView } from '../score-run';

interface JobRow {
  url: string;
  id: number;
  title: string;
  location: string;
  workplace: WorkplaceCode;
  countries: string[];
  regions: string[];
  techMatch: string[];
  fitScore: number | null;
  fetchedAt: Date;
  alertedAt: Date | null;
  status: 'NEW' | 'ALERTED' | 'APPLIED' | 'DISMISSED' | 'SAVED';
  /** ADR 0056: who hires, when an aggregator named them. */
  employer: string | null;
  company: { name: string; atsType: string };
}

interface RunRow {
  id: number;
  name: string;
  startedAt: Date;
  finishedAt: Date | null;
  status: CronRunStatus;
  stats: unknown;
  errorMessage: string | null;
}

export interface OverviewProps {
  counts: { status: string; count: number }[];
  recentMatches: JobRow[];
  latestRuns: { name: string; run: RunRow | null }[];
  fetchingEnabled: boolean;
  /** "" while the schedule lets every hour through; "Sleeping until Mon 07:05" otherwise (TASKS §16). */
  sleepingUntil: string;
  /** Matches waiting to be sent — for the window, for Alerts, for a chat — or null. */
  held: HeldLine | null;
  /** §17: watched companies, what they put up in the last 24h (ADR 0036), and the pages only a paste can read (TASKS N8). */
  watched: { companies: number; newJobs: number; toPaste: number };
  /** The numbers behind the cards, the chart and the right-hand column (overview-stats.ts). */
  stats: OverviewStats;
  /** The places the running searches hunt in — a row names them before the rest. */
  places: string[];
  /** The manual fetch in flight, if any — the button turns into a link to it. */
  fetchRun: FetchRun | null;
  /** A wizard step is still undone (skipped or not) — show the way back to /welcome. */
  finishSetup: boolean;
  /** What still stands before the first match (#716), and whether the card may start the watch; null once nothing does. */
  left: { rows: SetupLeftRow[]; canStart: boolean } | null;
  /** TASKS N11: open a match → compare → tailor, until the first comparison; null hides the card. */
  next: NextThing[] | null;
  /** Jobs stored unscored, and the one press that scores them (`score-run.ts`). */
  unscored: UnscoredView | null;
  /** Application packs prepared and not yet sent (ADR 0063); empty on an install that never asked for one. */
  readyPacks: ReadyPack[];
  /** How many are ready in all: the card lists only the newest few. */
  readyPacksTotal: number;
  flash?: FlashMessage | null;
}

/** What each status card is about, as a picture. */
const KPI_ICON: Record<KpiStatus, IconName> = {
  NEW: 'file-text',
  ALERTED: 'bell',
  APPLIED: 'send',
  SAVED: 'bookmark',
};

/** Technologies named on a row before the rest become a count. */
const ROW_TAGS = 3;

const QUIET_LINK = 'font-medium text-accent-strong transition-colors duration-150 hover:text-accent-deep';


export const OverviewPage: FC<OverviewProps> = ({
  counts,
  recentMatches,
  latestRuns,
  fetchingEnabled,
  sleepingUntil,
  held,
  watched,
  stats,
  places,
  fetchRun,
  finishSetup,
  left,
  next,
  unscored,
  readyPacks,
  readyPacksTotal,
  flash,
}) => {
  const byStatus = mapCounts(counts);
  const total = Object.values(byStatus).reduce((a, b) => a + b, 0);
  const failing = latestRuns.filter(({ run }) => run?.status === 'FAILED').length;
  const checked = stats.lastCheckedAt;

  return (
    <Layout title={t('nav.overview')} active="overview" refresh={30}>
      <PageHeader
        title={t('nav.overview')}
        meta={
          checked && (
            <span title={t('overview.lastCheckedTitle', { at: formatDate(checked) })}>
              {tRich('overview.lastChecked', {}, {
                at: () => (
                  <time datetime={checked.toISOString()}>
                    {formatDateShort(checked) === formatDateShort(new Date()) ? formatTime(checked) : formatStamp(checked)}
                  </time>
                ),
              })}
            </span>
          )
        }
        actions={
          <>
            {finishSetup && (
              <a href="/welcome" class="inline-flex" title={t('overview.someSetupStepsAreStill')}>
                <Badge tone="warn" size="md">
                  {t('overview.finishSetup')}
                  <Icon name="arrow-right" size={14} />
                </Badge>
              </a>
            )}
            <Badge tone={fetchingEnabled && !sleepingUntil ? 'ok' : 'neutral'} size="md">
              <span class="h-1.5 w-1.5 rounded-full bg-current" aria-hidden="true" />
              {!fetchingEnabled ? t('overview.pipelinePaused') : sleepingUntil ? t('overview.sleepingUntil', { when: sleepingUntil }) : t('overview.pipelineRunning')}
            </Badge>
            <FetchNowButton run={fetchRun} />
            {/* Quick master switch — same toggle as Settings → General. */}
            <form method="post" action="/settings/fetching-toggle" class="flex">
              <input type="hidden" name="back" value="/" />
              <input type="hidden" name="on" value={fetchingEnabled ? '0' : '1'} />
              <Button variant="secondary">
                <Icon name={fetchingEnabled ? 'pause' : 'play'} size={16} />
                {fetchingEnabled ? t('overview.pause') : t('overview.resume')}
              </Button>
            </form>
          </>
        }
      >
        {t('overview.yourJobSearchActivityAnd')}
      </PageHeader>
      <Flash flash={flash} />

      {/* What stands between the search and its alerts, said before any number. */}
      {left && <SetupLeftCard {...left} />}
      {!fetchingEnabled && !left && (
        <Notice tone="warn" class="mb-4">
          {t('overview.pausedNotice')}
        </Notice>
      )}
      {unscored && <UnscoredNotice {...unscored} class="mb-4" />}
      {fetchingEnabled && held && (
        <Notice tone="warn" class="mb-4">
          {tRich('overview.heldNotice', { text: held.text, action: held.action }, {
            link: (words) => (
              <a href={held.href} class="font-medium underline">
                {words}
              </a>
            ),
          })}
        </Notice>
      )}

      <section aria-label={t('overview.jobsByStatus')} class="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-[repeat(3,minmax(0,1fr))_minmax(18rem,27%)]">
        {KPI_STATUSES.map((status) => {
          const moved = stats.kpi[status].last24h;
          return (
            <StatCard
              label={statusLabel(status)}
              value={byStatus[status] ?? 0}
              tone={statusTone(status)}
              icon={KPI_ICON[status]}
              href={`/jobs?status=${status}`}
              hrefLabel={t('overview.openInJobs')}
              spark={stats.kpi[status].spark}
              delta={
                moved > 0
                  ? tRich('overview.kpi.moved', { n: moved }, { up: (words) => <span class="font-medium text-ok">{words}</span> })
                  : t('overview.kpi.still')
              }
            />
          );
        })}
      </section>
      <p data-ui="hint" class="mb-4 mt-2.5 text-meta tabular-nums text-ink-faint">
        {t('overview.totals', { total, dismissed: byStatus.DISMISSED ?? 0 })}
      </p>

      {next && <NextThingsCard steps={next} />}
      {readyPacks.length > 0 && <ReadyPacksCard packs={readyPacks} total={readyPacksTotal} />}

      <div class="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(18rem,27%)]">
        {/* #570: on a phone the latest matches come before the chart, so the first one is in the first screen. */}
        <div class="flex min-w-0 flex-col gap-4">
          <MatchesChart chart={stats.chart} funnel={stats.funnel} />
          <div class="order-first sm:order-none">
            <RecentMatches jobs={recentMatches} places={places} />
          </div>
        </div>

        <div class="grid min-w-0 gap-4 md:grid-cols-2 xl:grid-cols-1">
          <Card>
            <CardHeader
              title={t('overview.pipelineHealth')}
              info={t('overview.theLatestRunOfEach')}
              action={<CardLink href="/runs">{t('overview.viewHistory')}</CardLink>}
            >
              {failing > 0 && <Badge tone="danger">{t('overview.failing', { n: failing })}</Badge>}
            </CardHeader>
            <ul class="divide-y divide-line">
              {latestRuns.map(({ name, run }) => (
                <li class="flex items-center gap-3 py-2.5 first:pt-0 last:pb-0">
                  <span
                    class={`h-2 w-2 shrink-0 rounded-full ${run ? TONE_FILL[runBadge(run).tone] : 'bg-line-strong'}`}
                    aria-hidden="true"
                  />
                  {/* Wraps rather than cuts: a run's name runs half again as long in French or Ukrainian (#651). */}
                  <span class="min-w-0 flex-1 hyphens-auto break-words text-sm font-medium text-ink">{runName(name)}</span>
                  {/* The word, not the dot alone: said aloud for a healthy run, shown for one that is not. */}
                  {run && runBadge(run).ok && <span class="sr-only">{t('run.status.ok')}</span>}
                  {run && !runBadge(run).ok && <Badge tone={runBadge(run).tone}>{runBadge(run).label}</Badge>}
                  <span class="shrink-0 text-note tabular-nums text-ink-faint">
                    {run
                      ? `${formatRelative(run.startedAt)} · ${formatDuration(
                          run.finishedAt ? run.finishedAt.getTime() - run.startedAt.getTime() : null,
                        )}`
                      : t('overview.neverRan')}
                  </span>
                </li>
              ))}
            </ul>
          </Card>

          <Card>
            <CardHeader title={t('overview.recentActivity')} info={t('overview.whatTheSearchDidIn')}>
              <span class="shrink-0 text-note text-ink-faint">{t('overview.n24Hours')}</span>
            </CardHeader>
            <ul class="divide-y divide-line">
              <ActivityRow
                icon="download"
                title={stats.activity.fetched24h > 0 ? t('overview.activity.fetched', { n: stats.activity.fetched24h }) : t('overview.noNewJobsFetched')}
                at={stats.activity.lastFetchedAt}
              />
              <ActivityRow
                icon="search"
                title={stats.activity.matches24h > 0 ? t('overview.activity.matches', { n: stats.activity.matches24h }) : t('overview.noMatchesFound')}
                at={stats.activity.lastMatchAt}
                none={t('overview.noneInTheLast30')}
              />
              <ActivityRow
                icon="bell"
                title={stats.activity.alerts24h > 0 ? t('overview.activity.alerts', { n: stats.activity.alerts24h }) : t('overview.noAlertsSent')}
                at={stats.activity.lastAlertAt}
              />
              {watched.companies > 0 && (
                <ActivityRow
                  icon="building"
                  tone="neutral"
                  title={t('overview.activity.watched', { n: watched.companies })}
                  detail={
                    <>
                      {watched.newJobs === 0 ? (
                        t('overview.nothingNewInTheLast')
                      ) : (
                        <a href="/jobs?watched=1" class={QUIET_LINK}>
                          {t('overview.activity.newPostings', { n: watched.newJobs })}
                        </a>
                      )}
                      {watched.toPaste > 0 && (
                        <>
                          {' · '}
                          <a href="/companies#browser-pages" class={QUIET_LINK}>
                            {t('overview.activity.toPaste', { n: watched.toPaste })}
                          </a>
                        </>
                      )}
                    </>
                  }
                />
              )}
            </ul>
          </Card>

          {stats.stack.terms.length > 0 && (
            <Card>
              <CardHeader
                title={t('overview.jobsByStack')}
                info={t('overview.theTechnologiesFromYourSearches')}
              >
                <span class="shrink-0 text-note text-ink-faint">{t('overview.n30Days')}</span>
              </CardHeader>
              <ul class="space-y-2.5">
                {stats.stack.terms.map((entry) => {
                  const current = stats.chart.stack === entry.term;
                  return (
                    <li>
                      <a
                        href={`${overviewHref({ range: stats.chart.stackAllowed ? stats.chart.range : '30d', stack: current ? null : entry.term })}#matches`}
                        aria-current={current ? 'true' : undefined}
                        title={current ? t('overview.showEveryTechnologyAgain') : t('overview.stack.narrow', { tech: techLabel(entry.term) })}
                        class="group flex items-center gap-3 text-sm"
                      >
                        <span
                          translate="no"
                          class={`w-24 shrink-0 truncate transition-colors duration-150 group-hover:text-accent-strong ${
                            current ? 'font-semibold text-accent-strong' : 'text-ink'
                          }`}
                        >
                          {techLabel(entry.term)}
                        </span>
                        <span class="h-2 min-w-0 flex-1 overflow-hidden rounded-full bg-surface-overlay" aria-hidden="true">
                          <span
                            class={`block h-full rounded-full ${current ? 'bg-accent-strong' : 'bg-accent'}`}
                            style={`width:${Math.max(3, entry.share)}%`}
                          />
                        </span>
                        <span class="w-8 shrink-0 text-right tabular-nums text-ink-muted">{formatNumber(entry.count)}</span>
                      </a>
                    </li>
                  );
                })}
              </ul>
              <p data-ui="hint" class="mt-4 border-t border-line pt-3 text-meta text-ink-faint">
                {t('overview.stack.outOf', { n: stats.stack.matches })}
              </p>
            </Card>
          )}
        </div>
      </div>
      <script type="module" dangerouslySetInnerHTML={{ __html: OVERVIEW_BOOT }} />
    </Layout>
  );
};

/** The chart's hover and the technology select that submits itself — both optional to the page. */
const OVERVIEW_BOOT = `
import { wireCharts } from '/static/chart.mjs';
import { wireSelectCommits } from '/static/select-commit.mjs';
wireCharts(document);
wireSelectCommits(document);
`;

const RecentMatches: FC<{ jobs: JobRow[]; places: string[] }> = ({ jobs, places }) => (
  <Card flush>
    <CardHeader title={t('overview.recentMatches')} class="px-5 pb-3 pt-5" action={<CardLink href="/jobs?sort=fitScore_desc">{t('overview.viewAll')}</CardLink>} />
    {jobs.length === 0 ? (
      <Empty
        bare
        title={t('overview.noMatchesYet')}
        action={
          <Button href="/jobs" variant="secondary" size="sm">
            {t('overview.seeAllJobs')}
          </Button>
        }
      >
        {t('overview.aJobLandsHereWhen')}
      </Empty>
    ) : (
      <ul class="divide-y divide-line border-t border-line">
        {jobs.map((j) => {
          const place = placeLine(j, places);
          // Who hires, and the source to show when no employer was named (#444).
          const { name, via } = companyOnPage(j.employer, j.company);
          const who = name ?? t('job.companyNotNamed');
          const tech = techLabels(j.techMatch);
          return (
            <li class="flex items-center">
              <a
                href={`/jobs/${j.id}`}
                class="flex min-w-0 flex-1 items-center gap-3.5 px-5 py-3 transition-colors duration-150 hover:bg-surface-selected/40"
              >
                <Avatar name={name ?? ''} />
                <div class="min-w-0 flex-1">
                  <div class="truncate text-entity text-ink" translate="no">
                    {j.title}
                  </div>
                  {/* Who posted it (data, whatever language the page is in) and where — names in the reader's language, or the posting's own words. */}
                  <div class="mt-0.5 truncate text-note text-ink-faint" title={`${who} · ${place.title}`} translate="no">
                    <CompanyName name={name} />
                    {name === null && via !== null && j.company.atsType !== 'CERULEAN' && <> · {tRich('job.via', {}, { source: () => <span translate="no">{via}</span> })}</>} ·{' '}
                    <span translate={place.asPosted ? 'no' : undefined}>{place.text}</span>
                  </div>
                </div>
                {tech.length > 0 && (
                  // Two technologies where the column is narrow, three from 2xl; the rest is a count either way.
                  <div class="hidden shrink-0 items-center gap-1.5 lg:flex" translate="no" title={tech.join(', ')}>
                    {tech.slice(0, ROW_TAGS).map((label, i) => (
                      <span class={i === ROW_TAGS - 1 ? 'hidden 2xl:inline-flex' : 'inline-flex'}>
                        <Tag>{label}</Tag>
                      </span>
                    ))}
                    {tech.length >= ROW_TAGS && (
                      <span class="text-meta tabular-nums text-ink-faint 2xl:hidden">+{tech.length - (ROW_TAGS - 1)}</span>
                    )}
                    {tech.length > ROW_TAGS && (
                      <span class="hidden text-meta tabular-nums text-ink-faint 2xl:inline">+{tech.length - ROW_TAGS}</span>
                    )}
                  </div>
                )}
                <div class="flex shrink-0 items-center gap-3">
                  <FitBadge score={j.fitScore} />
                  <span class="hidden sm:inline-flex">
                    <StatusBadge status={j.status} />
                  </span>
                  <span class="hidden w-14 text-right text-note tabular-nums text-ink-faint sm:block">
                    <When at={j.alertedAt ?? j.fetchedAt} />
                  </span>
                </div>
              </a>
              {j.company.atsType === 'CERULEAN' && <CeruleanLink url={j.url} class="pr-4" />}
            </li>
          );
        })}
      </ul>
    )}
  </Card>
);

/** One line of what happened: its picture, the count in words, and when it last did — or that it never has. */
const ActivityRow: FC<{ icon: IconName; title: string; at?: Date | null; none?: string; detail?: Child; tone?: Tone }> = ({
  icon,
  title,
  at,
  none = t('overview.noneYet'),
  detail,
  tone = 'ok',
}) => (
  <li class="flex items-center gap-3 py-3 first:pt-0 last:pb-0">
    <IconTile icon={icon} tone={tone} class="h-9 w-9 !rounded-full" />
    <div class="min-w-0 flex-1">
      <div class="break-words text-sm font-medium text-ink">{title}</div>
      <div class="mt-0.5 break-words text-note text-ink-faint">
        {detail ?? (at ? tRich('overview.latestAt', {}, { when: () => <When at={at} /> }) : none)}
      </div>
    </div>
  </li>
);

function mapCounts(rows: { status: string; count: number }[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const r of rows) out[r.status] = r.count;
  return out;
}

function runTone(status: CronRunStatus): Tone {
  if (status === 'OK') return 'ok';
  if (status === 'FAILED') return 'danger';
  return 'info';
}

function runLabel(status: CronRunStatus): string {
  if (status === 'OK') return t('run.status.ok');
  if (status === 'FAILED') return t('run.status.failed');
  return t('run.status.running');
}

/** A run's badge. A run that finished and scored nothing it tried to is not "OK" to a reader, whatever its status (runs-summary.ts:unscoredRun). */
export function runBadge(run: { status: CronRunStatus; stats: unknown }): { tone: Tone; label: string; ok: boolean } {
  if (unscoredRun(run.status, run.stats)) return { tone: 'warn', label: t('run.status.unscored'), ok: false };
  return { tone: runTone(run.status), label: runLabel(run.status), ok: run.status === 'OK' };
}

/** The loop the product is for, in three steps, until the user has walked it once (TASKS N11). */
/** What the worker prepared while nobody watched: read the edits, download the file, apply. */
const ReadyPacksCard: FC<{ packs: ReadyPack[]; total: number }> = ({ packs, total }) => (
  <Card class="mb-4">
    <SectionTitle>{t('overview.packs.title', { n: Math.max(total, packs.length) })}</SectionTitle>
    <ul class="mt-2 divide-y divide-line">
      {packs.map((p) => {
        const when = { when: () => <When at={p.finishedAt} /> };
        return (
          <li class="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-2">
            <a href={jobHref(p.jobId, 'pack')} class={`min-w-0 ${QUIET_LINK}`} translate="no">
              {p.title} — {p.company}
            </a>
            <span class="text-meta tabular-nums text-ink-faint">
              {p.scoreBefore === null
                ? tRich('overview.packs.prepared', {}, when)
                : p.scoreAfter !== null && p.scoreAfter !== p.scoreBefore
                  ? tRich('overview.packs.preparedMoved', { before: p.scoreBefore, after: p.scoreAfter }, when)
                  : tRich('overview.packs.preparedMatch', { score: p.scoreBefore }, when)}
            </span>
          </li>
        );
      })}
    </ul>
  </Card>
);

/** The list a new install reads instead of four zeros: what is done, what is left, one way into each (#716). */
const SetupLeftCard: FC<{ rows: SetupLeftRow[]; canStart: boolean }> = ({ rows, canStart }) => (
  <Card class="mb-4">
    <SectionTitle>{t('overview.left.title')}</SectionTitle>
    <ol class="mt-3 divide-y divide-line">
      {rows.map((row) => (
        <li class="flex flex-wrap items-center gap-x-3 gap-y-1 py-2.5">
          <span
            class={`inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full border ${row.done ? 'border-ok/40 bg-ok/10 text-ok' : 'border-line-strong'}`}
            aria-hidden="true"
          >
            {row.done && <MarkIcon kind="check" class="!h-3 !w-3" />}
          </span>
          <div class="min-w-0 flex-1">
            <div class={`text-label ${row.done ? 'text-ink-muted' : 'text-ink'}`}>
              {row.href && !row.done ? (
                <a href={row.href} class={QUIET_LINK}>
                  {t(row.title)}
                </a>
              ) : (
                t(row.title)
              )}
              {row.done && <span class="sr-only"> — {t('overview.left.done')}</span>}
            </div>
            {!row.done && (
              <p data-ui="hint" class="text-meta text-ink-faint">
                {row.key === 'watch' && !canStart ? t('overview.left.watch.later') : t(row.hint)}
              </p>
            )}
          </div>
          {row.key === 'watch' && canStart && (
            <form method="post" action="/settings/fetching-toggle" class="flex">
              <input type="hidden" name="back" value="/" />
              <input type="hidden" name="on" value="1" />
              <Button size="sm">{t('overview.left.start')}</Button>
            </form>
          )}
        </li>
      ))}
    </ol>
  </Card>
);

const NextThingsCard: FC<{ steps: NextThing[] }> = ({ steps }) => (
  <Card class="mb-4">
    <SectionTitle>{t('overview.nextThreeThings')}</SectionTitle>
    <ol class="mt-3 grid gap-5 md:grid-cols-3">
      {steps.map((s, i) => (
        <li class="min-w-0">
          <div class="text-label text-ink">
            <span class="tabular-nums text-ink-faint">{i + 1}.</span>{' '}
            {s.href ? (
              <a href={s.href} class={QUIET_LINK}>
                {s.title}
              </a>
            ) : (
              s.title
            )}
          </div>
          <p data-ui="hint" class="mt-1 text-meta text-ink-faint">
            {s.body}
          </p>
        </li>
      ))}
    </ol>
  </Card>
);
