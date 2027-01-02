/** @jsxImportSource hono/jsx */
import type { FC } from 'hono/jsx';
import { formatList } from '../../i18n/format';
import { t } from '../../i18n/t';
import type { Skill } from '../../practice/progress';
import { spokenLanguage, type Spoken } from '../../practice/spoken';
import type { StoredRound } from '../../practice/store';
import type { FlashMessage } from '../flash';
import { Layout } from '../layout';
import { roundFor, type PracticeJob } from '../practice-jobs';
import { Button, Card, CardHeader, ConfirmAction, Empty, Flash, Hint, PageHeader, Select } from '../ui';
import { answerHref, PART_LABEL } from './practice-answer';
import { RoundFields, RoundList } from './practice-rounds-card';

/* The Practice page (ADR 0074): one press to a round, the rounds held, and where all of it is kept. */

export const PracticeHomePage: FC<{
  /** In the order they are offered. */
  jobs: (PracticeJob & { language: string | null })[];
  /** The language offered first. */
  language: Spoken;
  /** What keeps coming out weak in the answers so far, and what holds. */
  habits: { weak: Skill[]; holds: Skill[] };
  /** The latest ones, newest first. */
  rounds: (StoredRound & { jobName: string })[];
  /** Something is stored: there is something to download and to delete. */
  anything: boolean;
  costHint: string;
  privacy: string;
  flash?: FlashMessage | null;
}> = ({ jobs, language, habits, rounds, anything, costHint, privacy, flash }) => {
  const [first] = jobs;
  return (
    <Layout title={t('nav.practice')} active="practice">
      <PageHeader title={t('nav.practice')}>{t('practice.home.intro')}</PageHeader>
      <Flash flash={flash} />
      <div class="space-y-5">
        {first ? (
          <Card>
            <form method="post" action="/practice" class="space-y-2">
              <div class="flex flex-wrap items-end gap-3">
                <label class="block min-w-0 basis-full sm:max-w-md">
                  <span class="block text-label text-ink">{t('practice.home.job')}</span>
                  <Select name="jobId" class="mt-1.5">
                    {jobs.map((job) => (
                      <option value={job.id} data-language={spokenLanguage(job.language) ?? language} selected={job === first} translate="no">
                        {job.name}
                      </option>
                    ))}
                  </Select>
                </label>
                <RoundFields suggested={roundFor(first)} language={language} />
                <Button>{t('round.start')}</Button>
              </div>
              <Hint>{privacy ? [t('round.cost'), costHint, privacy].filter(Boolean).join(' ') : t('round.noEngine')}</Hint>
            </form>
          </Card>
        ) : (
          <Empty title={t('practice.home.noJobs')} action={<Button href="/jobs/new">{t('job.new.pasteAJob')}</Button>}>
            {t('practice.home.noJobsWhy')}
          </Empty>
        )}
        {first && <HabitsCard habits={habits} job={first} />}
        {rounds.length > 0 && (
          <Card>
            <CardHeader title={t('practice.home.rounds')} />
            <RoundList rounds={rounds} />
          </Card>
        )}
        {anything && (
          <Card>
            <CardHeader title={t('practice.home.kept')} />
            <p class="text-sm text-ink-muted">{t('practice.home.keptWhere')}</p>
            <div class="mt-3 flex flex-wrap items-center gap-3">
              <Button href="/practice/export.md" variant="secondary">
                {t('practice.home.download')}
              </Button>
              <ConfirmAction action="/practice/delete" label={t('practice.home.delete')} confirm={t('practice.home.deleteConfirm')} variant="danger" />
            </div>
          </Card>
        )}
      </div>
      {first && <script type="module" dangerouslySetInnerHTML={{ __html: JOB_LANGUAGE }} />}
    </Layout>
  );
};

/** Another job's own questions may be in another language, and a round asks them only in theirs. */
const JOB_LANGUAGE = `
const { jobId, language } = document.querySelector('form[action="/practice"]').elements;
jobId.addEventListener('change', () => { language.value = jobId.selectedOptions[0].dataset.language; });
`;

/** What the answers so far say to work on, and a short round on it. Nothing until there are enough of them. */
const HabitsCard: FC<{ habits: { weak: Skill[]; holds: Skill[] }; job: PracticeJob }> = ({ habits: { weak, holds }, job }) =>
  weak.length + holds.length === 0 ? null : (
    <Card>
      <CardHeader title={t('practice.habits.title')} />
      {weak.length > 0 ? (
        <ul class="space-y-1.5 text-sm text-ink-muted">
          {weak.map((skill) => (
            <li>
              <span class="font-medium text-ink">{t(PART_LABEL[skill.part])}</span> — {t('practice.habits.weak', { n: skill.weak, of: skill.of })}{' '}
              {skill.lastWeak && (
                <a href={answerHref(skill.lastWeak)} aria-label={`${t('practice.habits.see')}: ${t(PART_LABEL[skill.part])}`} class="text-accent-strong hover:underline">
                  {t('practice.habits.see')}
                </a>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p class="text-sm text-ink-muted">{t('practice.habits.none')}</p>
      )}
      {holds.length > 0 && <p class="mt-2 text-note text-ink-muted">{t('practice.habits.holds', { skills: formatList(holds.map((skill) => t(PART_LABEL[skill.part]))) })}</p>}
      <form method="post" action="/practice" class="mt-4 space-y-2">
        <input type="hidden" name="jobId" value={job.id} />
        <input type="hidden" name="round" value="warmup" />
        <Button variant="secondary">{t('practice.habits.warmUp')}</Button>
        <Hint>
          {t('practice.habits.warmUpHint')} {t('practice.habits.keptWith')} <span translate="no">{job.name}</span>.
        </Hint>
      </form>
    </Card>
  );
