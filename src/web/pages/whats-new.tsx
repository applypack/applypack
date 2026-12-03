/** @jsxImportSource hono/jsx */
import type { FC } from 'hono/jsx';
import { inlineParts, type Release, type ReleaseSection } from '../../changelog';
import type { MessageKey } from '../../i18n/catalog';
import { currentLocale } from '../../i18n/locale';
import { t } from '../../i18n/t';
import { Layout } from '../layout';
import { Badge, Card, CardLink, Code, Empty, Hint, PageHeader } from '../ui';

/** One release as the page draws it: `fresh` marks the ones that came since the notes were last opened. */
export interface ReleaseView extends Release {
  fresh: boolean;
}

const ALL_RELEASES = 'https://github.com/applypack/applypack/blob/main/CHANGELOG.md';

/** Keep a Changelog's own headings, in the reader's language; any other heading stays as the file wrote it. */
const HEADINGS: Record<string, MessageKey> = {
  added: 'whatsNew.added',
  changed: 'whatsNew.changed',
  fixed: 'whatsNew.fixed',
  removed: 'whatsNew.removed',
  deprecated: 'whatsNew.deprecated',
  security: 'whatsNew.security',
};

/** A changelog line: its bold and its code kept, everything else as text. The notes are written in English. */
const Line: FC<{ text: string }> = ({ text }) => (
  <>
    {inlineParts(text).map((p) =>
      p.kind === 'strong' ? <strong class="font-medium text-ink">{p.text}</strong> : p.kind === 'code' ? <Code>{p.text}</Code> : p.text,
    )}
  </>
);

const Section: FC<{ section: ReleaseSection }> = ({ section }) => {
  const known = HEADINGS[section.heading.toLowerCase()];
  return (
    <div>
      {section.heading !== '' && (
        <h3 class="mb-2 text-label text-ink">{known ? t(known) : <span lang="en">{section.heading}</span>}</h3>
      )}
      <div lang="en" class="space-y-2 text-sm text-ink-muted">
        {section.notes.map((n) => (
          <p>
            <Line text={n} />
          </p>
        ))}
        {section.items.length > 0 && (
          <ul class="list-disc space-y-1.5 pl-5">
            {section.items.map((item) => (
              <li>
                <Line text={item} />
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
};

export const WhatsNewPage: FC<{ releases: ReleaseView[]; version: string }> = ({ releases, version }) => (
  <Layout title={t('whatsNew.title')}>
    <PageHeader title={t('whatsNew.title')} actions={<CardLink href={ALL_RELEASES}>{t('whatsNew.allReleases')}</CardLink>}>
      {t('whatsNew.intro', { version })}
    </PageHeader>
    {currentLocale() !== 'en' && releases.length > 0 && <Hint class="mb-4">{t('whatsNew.inEnglish')}</Hint>}
    {releases.length === 0 ? (
      <Empty title={t('whatsNew.none.title')}>{t('whatsNew.none.body')}</Empty>
    ) : (
      <div class="space-y-4">
        {releases.map((r) => (
          <Card>
            <div class="mb-3 flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <h2 class="text-section text-ink" translate="no">
                v{r.version}
              </h2>
              {r.date && (
                <time datetime={r.date} class="text-meta text-ink-faint" translate="no">
                  {r.date}
                </time>
              )}
              {r.fresh && <Badge tone="ok">{t('whatsNew.new')}</Badge>}
            </div>
            <div class="space-y-4">
              {r.sections.map((s) => (
                <Section section={s} />
              ))}
            </div>
          </Card>
        ))}
      </div>
    )}
  </Layout>
);
