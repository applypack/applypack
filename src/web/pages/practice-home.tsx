/** @jsxImportSource hono/jsx */
import type { FC } from 'hono/jsx';
import { t } from '../../i18n/t';
import type { StoredRound } from '../../practice/store';
import type { FlashMessage } from '../flash';
import { Layout } from '../layout';
import { roundFor, type PracticeJob } from '../practice-jobs';
import { Button, Card, CardHeader, ConfirmAction, Empty, Flash, Hint, PageHeader, Select } from '../ui';
import { RoundFields, RoundList } from './practice-rounds-card';

/* The Practice page (ADR 0074): one press to a round, the rounds held, and where all of it is kept. */

export const PracticeHomePage: FC<{
  /** In the order they are offered. */
  jobs: PracticeJob[];
  /** The latest ones, newest first. */
  rounds: (StoredRound & { jobName: string })[];
  /** Something is stored: there is something to download and to delete. */
  anything: boolean;
  costHint: string;
  privacy: string;
  flash?: FlashMessage | null;
}> = ({ jobs, rounds, anything, costHint, privacy, flash }) => {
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
                      <option value={job.id} selected={job === first} translate="no">
                        {job.name}
                      </option>
                    ))}
                  </Select>
                </label>
                <RoundFields suggested={roundFor(first)} />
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
    </Layout>
  );
};
