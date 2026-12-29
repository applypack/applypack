/** @jsxImportSource hono/jsx */
import { Layout } from '../layout';
import { Button, Empty } from '../ui';
import { t } from '../../i18n/t';
import type { MessageKey } from '../../i18n/catalog';

/**
 * What a page that is not there says (#768). A dismissed job is deleted after
 * 30 days, and a message, a bookmark or the browser's history still points at
 * it: the answer used to be two bare words and no way back.
 */
export type MissingKind = 'job' | 'page' | 'address' | 'form' | 'large';

/**
 * Which sentence a refusal gets, or null when it is not one a page words: a
 * job that is gone, a page that never was, an address we could not read — and
 * a form we could not take, which used to answer with two words on a white
 * page ("Bad fact") because only a GET was dressed (#798).
 */
export function missingKind(method: string, status: number, path: string): MissingKind | null {
  const sent = method !== 'GET';
  if (sent && status === 413) return 'large';
  // A form's 404 is a resume, a comparison or a letter as often as the job its path names.
  if (sent) return status === 400 || status === 404 ? 'form' : null;
  if (status === 400) return 'address';
  if (status !== 404) return null;
  return /^\/jobs\/\d+(?:\/|$)/.test(path) ? 'job' : 'page';
}

const WORDS: Record<MissingKind, { title: MessageKey; body: MessageKey }> = {
  job: { title: 'missing.job.title', body: 'missing.job.body' },
  page: { title: 'missing.page.title', body: 'missing.page.body' },
  address: { title: 'missing.address.title', body: 'missing.address.body' },
  form: { title: 'missing.form.title', body: 'missing.form.body' },
  large: { title: 'missing.form.title', body: 'missing.large.body' },
};

/** `said` is the route's own sentence, when it says more than the kind does. */
export function missingPage(kind: MissingKind, said?: string) {
  const words = WORDS[kind];
  return (
    <Layout title={t(words.title)} active={kind === 'job' ? 'jobs' : undefined}>
      <div class="mx-auto w-full max-w-2xl pt-6 lg:pt-16">
        <Empty
          title={t(words.title)}
          action={
            <div class="flex flex-wrap justify-center gap-2">
              <Button href="/jobs">{t('missing.toJobs')}</Button>
              <Button href="/" variant="secondary">
                {t('missing.toOverview')}
              </Button>
            </div>
          }
        >
          {said ?? t(words.body)}
        </Empty>
      </div>
    </Layout>
  );
}
