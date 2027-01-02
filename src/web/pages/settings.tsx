/** @jsxImportSource hono/jsx */
import type { Child, FC, PropsWithChildren } from 'hono/jsx';
import type { Profile } from '@prisma/client';
import { Layout } from '../layout';
import { Icon, type IconName } from '../icons';
import {
  ActionForm,
  Badge,
  Button,
  Card,
  Checkbox,
  CardLink,
  Code,
  ConfirmAction,
  Disclosure,
  Empty,
  Field,
  FILE_INPUT_CLASS,
  Flash,
  Hint,
  Input,
  MarkIcon,
  More,
  Notice,
  PageHeader,
  PillCheckbox,
  Radio,
  Select,
  SUBMIT_ONCE,
  Table,
  Tag,
  TagListInput,
  Td,
  Textarea,
  ToggleRow,
  Tr,
  When,
} from '../ui';
import { formatDate } from '../format';
import { isNewer } from '../../versions';
import { REAPPLY_CHOICES } from '../../employer';
import { COVER_LETTER_MODES, PACK_LIMITS, POLICY_SECTIONS, type CoverLetterMode, type PackSettings } from '../../pack/settings';
import type { FlashMessage } from '../flash';
import type { LoginItemState } from '../login-item-io';
import type { LogView } from '../log-tail';
import type { TrialView } from '../engine-trial-run';
import { TRIAL_SIZE } from '../engine-trial';
import { describeCount, wordedSource, type SourceGroup } from '../source-groups';
import { dotClassFor, MAX_STAGE_LABEL, MAX_WORK_STAGES } from '../stage-config';
import { formatPriorityRulesText, parsePriorityRules, ruleRows, type RuleRow } from '../../priority-rules';
import { COUNTRIES, REGIONS } from '../../countries';
import { RELOCATION_CODES, RELOCATION_LABEL } from '../../eligibility';
import { PROFILE_WORKPLACES } from '../../location';
import { isBlankProfile, MAX_ACTIVE_PROFILES } from '../../profile-guards';
import { MAX_MIN_SALARY_USD } from '../profile-form';
import { retentionChoices } from '../retention-choices';
import { SENIORITY_LEVELS } from '../../resume/profile-draft';
import { ACCEPTED_EXTENSIONS } from '../../resume/resume-text';
import { MAX_UPLOAD_MB } from '../upload';
import { placeExtrasSet, searchScheduleIsDefault, splitEngines } from '../settings-fold';
import { ALERT_MODES, ALL_DAYS, FETCH_EVERY, MAX_DIGEST_HOURS, describeCadence, describeSchedule, type Schedule } from '../../user-schedule';
import { KIND_LABEL } from '../../notify/targets';
import { SCHEDULE_HREF, type HeldLine } from '../held-line';
import { RENAMED_ZONES } from '../time-zones';
import { AiPlan, BILLING_TONE } from './ai-plan';
import { LOCAL_WINDOW_ID, planSummary, type AiPlanRow } from '../ai-plan';
import { billingWords, formatUsd } from '../../ai-spend';
import type { AiBilling } from '../../ai-usage';
import type { MessageKey } from '../../i18n/catalog';
import { weekdayName } from '../../i18n/format';
import { countryChip, placeName, workplaceName } from '../../i18n/places';
import type { LinkListState } from '../../link-list-store';
import { PACK_MB } from '../../practice/speech-pack';
import type { SpeechState } from '../../practice/speech-store';
import { LINK_LIST_HOME, LINK_LIST_NAME } from '../../link-list';
import { t } from '../../i18n/t';
import { LanguageSettings } from '../language-menu';
import type { ProfileLine } from '../profile-line';
import { tRich } from '../rich';
import { techLabel } from '../tech-label';

interface MaskedTarget {
  id: number;
  name: string;
  kind: TargetKind;
  /** The token / chat or the webhook, its secret masked (notify/targets.ts). */
  destination: string;
  active: boolean;
  createdAt: Date;
  lastUsed: Date | null;
}

interface ProfileListItem {
  id: number;
  name: string;
  /** Running: scored on every tick, alerts on its own threshold (ADR 0028). */
  running: boolean;
  /** The primary — supplies defaults everywhere, and always runs. */
  primary: boolean;
  /** No required stack and no role types — running is gated (issue #50). */
  blank: boolean;
  /** What it hunts, in one line (web/profile-line.ts). */
  line: ProfileLine;
}

type TargetKind = keyof typeof KIND_LABEL;

interface AvailableTarget {
  id: number;
  name: string;
  kind: TargetKind;
  active: boolean;
}

interface ResumeListItem {
  id: number;
  name: string;
  isDefault: boolean;
  scannedAt: Date | null;
}

export interface AiEngineRow {
  id: string;
  label: string;
  desc: string;
  ok: boolean;
  detail: string;
  /** What its last calls say is wrong with it, worded — the probe behind `ok` cannot know (#413). Null while calls get through. */
  trouble: string | null;
  enabled: boolean;
  /** Index in the priority chain; -1 when disabled. */
  position: number;
  /** Not enabled, but answering every call because nothing enabled can run here. */
  lastResort: boolean;
  /** False when Disable would store the same list again — the .env engine alone in it. */
  canToggle: boolean;
  /** The tasks the page shows and whether this engine takes each (ADR 0060); one it cannot do at all — the web check, with no web search — is not offered. */
  tasks: { id: string; label: string; taken: boolean; offered: boolean }[];
  classifierModel: string;
  resumeModel: string;
  coverModel: string;
  classifierDefault: string;
  resumeDefault: string;
  coverDefault: string;
  /** Family model ids for the selects; on a free-text engine, the suggestions its server listed. */
  options: string[];
  freeTextModels: boolean;
  /** A base-URL engine's server (TASKS S1, ADR 0057): where calls go, whether it was set here, whether it is on this machine. */
  server: EngineServer | null;
  /** Whose money a call on this engine spends (ai-usage.ts:billingOf, ADR 0055). */
  billing: AiBilling;
  /** The .env variable this engine's key mirrors; null = login-only engine. */
  keyEnvVar: string | null;
  /** Where the credential comes from right now (ADR 0027). */
  keySource: 'db' | 'env' | 'none';
  /** Last four characters of the stored key — never the key itself. */
  maskedKey: string;
  /** The engine trial under its tasks (#412); null on an engine that is not in the list. */
  trial: TrialView | null;
  /** One sentence per ticked task whose prompt did not fit this engine's window lately (#411). */
  misfits: string[];
}

export interface EngineServer {
  /** The route the row posts to, and the .env variable a cleared address falls back to. */
  action: string;
  envVar: string;
  label: string;
  hint: string;
  /** The rest of the explanation, folded under the hint. */
  more?: string;
  value: string;
  stored: boolean;
  /** `.env` names the address; otherwise an address not stored here is the built-in default. */
  fromEnv: boolean;
  local: boolean;
  /** The local engine's context window: the stored choice and the ones offered. */
  context?: { value: number; choices: readonly number[] };
}

/** Everything the Schedule section renders, resolved by the route (TASKS §16). */
export interface ScheduleView {
  schedule: Schedule;
  /** The zone in force — the stored one, else the install's (`TZ`) — under its current name. */
  zone: string;
  /** IANA zones the runtime knows, under current names: the picker's suggestions. */
  zones: readonly string[];
  /** "today at 14:05" — already formatted in the schedule's own zone. */
  nextFetch: string;
  /** Matches waiting to be sent — for the window, for Alerts, for a chat — or null. */
  held: HeldLine | null;
}

export interface AiStatusSummary {
  /** Who does what: each task with the engines a call for it tries, in order (web/ai-plan.ts). */
  plan: AiPlanRow[];
  skipped: string[];
  /** A pay-per-token engine answering a task ahead of one a plan covers (ai-spend.ts:billingNotes). */
  billingNotes: string[];
}

/**
 * Link-based sub-navigation (?tab=…): one route, server picks the sections.
 * POST routes redirect back to the tab their setting lives on. A tab's label
 * is the catalog's `settings.tab.<id>`.
 */
const SETTINGS_TABS = ['profile', 'sources', 'notifications', 'applications', 'automation', 'ai', 'general', 'screening'] as const;

export type SettingsTab = (typeof SETTINGS_TABS)[number];

export function isSettingsTab(value: unknown): value is SettingsTab {
  return (SETTINGS_TABS as readonly unknown[]).includes(value);
}


/** What "Fill from resume" replaced — rendered as an unsaved-draft notice. */
export interface ProfileDraftNotice {
  resumeName: string;
  changed: string[];
  warnings: string[];
}

export interface SettingsProps {
  /** `?fill=<resume id>` from a resume's page: the fill form starts on that resume (TASKS R20). */
  fillResumeId?: number;
  telegramEnabled: boolean;
  classifierMode: 'single' | 'two_stage';
  applicationTrackingEnabled: boolean;
  /** Full funnel order with job counts; fixed rows carry no edit controls. */
  pipelineStages: { key: string; label: string; count: number; fixed: boolean }[];
  staleApplicationsDigestEnabled: boolean;
  /** ADR 0056: turn postings away at a company applied to in the last N days; null = off. */
  reapplyDays: number | null;
  /** #487: the address the dashboard is opened at, for links in messages (null = none), and the one this page was asked at. */
  dashboard: { url: string | null; here: string };
  /** ADR 0063: application packs — off, and these defaults, until the person saves the form. */
  pack: PackSettings;
  /** TASKS N9: the optional weekly look at GitHub's releases, and what it last saw. */
  updates: { enabled: boolean; current: string; latest: string | null; checkedAt: Date | null };
  /** ADR 0069: the optional list of known phishing hosts, and what is stored of it. */
  linkList: { enabled: boolean; state: LinkListState | null };
  /** TASKS S5: the system's login entry for `npm start`; unavailable in Docker and dev. */
  loginItem: LoginItemState;
  /** ADR 0071: the model that hears spoken practice answers. */
  speech: SpeechState;
  logs: LogView;
  sourceHealthAlerts: boolean;
  disabledSources: string[];
  /** Off on /discovery stops the HN thread as surely as unticking its pill here. */
  hnParserEnabled: boolean;
  /** ADR 0034: the keyed sources' credential rows — origins and masks only, never a value. */
  sourceKeyRows: SourceKeyRow[];
  sourceGroups: SourceGroup[];
  fetchingEnabled: boolean;
  schedule: ScheduleView;
  aiEngines: AiEngineRow[];
  aiStatus: AiStatusSummary;
  /** The monthly ceiling on billed AI money in cents (null = none), and what this UTC month has billed, micro-dollars. */
  aiBudget: { cents: number | null; billedThisMonthMicro: number };
  targets: MaskedTarget[];
  profiles: ProfileListItem[];
  activeProfile: Profile | null;
  /** What "Save & re-classify" asks first: how many jobs, and what a call costs (#562). */
  reclassifyQuestion: string;
  availableTargets: AvailableTarget[];
  resumes: ResumeListItem[];
  /** Employer mode (ADR 0049) and its guardrails (ADR 0048). */
  screening: ScreeningSettings;
  activeTab: SettingsTab;
  flash?: FlashMessage | null;
  /** Set by `?draft=`, where "Fill from a resume" lands: the editor shows draft values. */
  profileDraft?: ProfileDraftNotice | null;
  /** A refused save, sent back (#549): the countries and score adjustments as they were typed. */
  profileSent?: ProfileSentText | null;
  /** A refused Telegram connection, sent back open (#549): the name and the chat id as typed, never the token. */
  telegramSent?: { name: string; chatId: string } | null;
  /** A refused Discord webhook, sent back open (#607): the name as typed, never the URL. */
  discordSent?: { name: string } | null;
  /** `?keys=<source>` after its keys were saved: that card stays open, so its state can be read (#561). */
  openSourceKeys?: string;
}

/** What a refused save shows as it was typed, where the stored form of the field could not hold it. */
export interface ProfileSentText {
  countries: string[];
  priorityRules: string;
}

export interface ScreeningSettings {
  enabled: boolean;
  retentionDays: number;
  retentionMin: number;
  retentionMax: number;
  /** The recommended length, marked in the picker. */
  retentionDefault: number;
  /** The engine the calls would go to, and whether it is a personal subscription (guardrail 5). */
  engineLabel: string;
  engineSubscription: boolean;
  screenings: number;
  notice: string;
  legalNote: string;
}

/** A resume in a picker: its name, and what the reader should know about it before choosing it. */
function resumeOption(r: ResumeListItem, scanned = true): string {
  return t('settings.resumeOption', { name: r.name, isDefault: r.isDefault ? 'yes' : 'no', scanned: scanned ? 'yes' : 'no' });
}

/**
 * A settings section: its title and one sentence above its controls; what else
 * is worth knowing sits behind "How this works" (DESIGN.md, the Disclosure Rule).
 * It is a part of the tab's one raised surface, which draws the hairline
 * between sections (the One-Surface-Per-Region Rule) — so a section brings no
 * card of its own, and neither do its controls.
 */
const COVER_LETTER_LABEL = {
  never: 'settings.pack.letter.never',
  asked: 'settings.pack.letter.asked',
  always: 'settings.pack.letter.always',
} as const satisfies Record<CoverLetterMode, MessageKey>;

const POLICY_SECTION_LABEL = {
  title: 'settings.pack.section.title',
  summary: 'settings.pack.section.summary',
  skills: 'settings.pack.section.skills',
  experience: 'settings.pack.section.experience',
} as const satisfies Record<(typeof POLICY_SECTIONS)[number], MessageKey>;

const Section: FC<PropsWithChildren<{ title: string; desc?: string | Child; more?: Child; id?: string }>> = ({
  title,
  desc,
  more,
  id,
  children,
}) => (
  <Card variant="flat" id={id} class="scroll-mt-4 px-5 py-7">
    <h2 class="text-section text-ink">{title}</h2>
    {desc && <p data-ui="hint" class="mt-1 text-sm leading-5 text-ink-muted">{desc}</p>}
    {more && <More class="mt-1">{more}</More>}
    <div class="mt-4 min-w-0 space-y-4">{children}</div>
  </Card>
);


/** ADR 0071: a row for the speech model only where somebody has asked for it. */
function speechShown(speech: SpeechState): boolean {
  return speech.status === 'installed' || speech.status === 'downloading' || (speech.status === 'absent' && speech.partly);
}

/** What the last update check saw, in one sentence. */
const UpdateLine: FC<{ current: string; latest: string | null; checkedAt: Date }> = ({ current, latest, checkedAt }) => (
  <Hint>
    {latest === null
      ? t('settings.updates.nothing', { at: formatDate(checkedAt) })
      : isNewer(current, latest)
        ? t('settings.updates.newer', { latest, at: formatDate(checkedAt) })
        : t('settings.updates.latest', { at: formatDate(checkedAt) })}
  </Hint>
);

/**
 * The schedule (TASKS §16.3), as three forms on the tabs where a person looks
 * for each part: when to search on Job search, when alerts arrive on
 * Notifications, the time zone under General. Each posts its `part`, and the
 * route keeps the stored rest. Whole hours only and no JavaScript: the day
 * pills are plain checkboxes, read with `parseBody({ all: true })` (gotcha 1).
 */
const HOURS = Array.from({ length: 24 }, (_, h) => h);

const HourSelect: FC<{ name: string; value: number; label: string; hint?: string }> = ({ name, value, label, hint }) => (
  <Field label={label} hint={hint} class="w-40">
    <Select name={name}>
      {HOURS.map((h) => (
        <option value={String(h)} selected={h === value}>
          {String(h).padStart(2, '0')}:00
        </option>
      ))}
    </Select>
  </Field>
);

const DayPills: FC<{ name: string; days: readonly number[] }> = ({ name, days }) => (
  <fieldset class="mt-1.5">
    <legend class="sr-only">{t('settings.days')}</legend>
    <div class="flex flex-wrap gap-1.5">
      {ALL_DAYS.map((d) => (
        <PillCheckbox name={name} value={String(d)} checked={days.includes(d)}>
          {weekdayName(d)}
        </PillCheckbox>
      ))}
    </div>
  </fieldset>
);

/**
 * The browser's zone is offered, never filled in (#538): until the person
 * presses "Use …", the hours and every date stay in the zone in force. The
 * offer shows only when the browser's zone is another one, compared by the
 * browser's own reading of both names, so Europe/Kiev and Europe/Kyiv are one.
 */
const BROWSER_ZONE_JS = [
  `const names = ${JSON.stringify(RENAMED_ZONES)};`,
  "const id = (z) => { try { return new Intl.DateTimeFormat('en-US', { timeZone: z }).resolvedOptions().timeZone; } catch { return null; } };",
  'const z = Intl.DateTimeFormat().resolvedOptions().timeZone;',
  "const f = document.getElementById('browser-zone');",
  'if (f && z && id(z) && id(z) !== id(f.dataset.zone)) {',
  'f.elements.timezone.value = names[z] ?? z;',
  "document.querySelectorAll('[data-browser-zone-name]').forEach((n) => { n.textContent = names[z] ?? z; });",
  "document.querySelectorAll('[data-zone-offer]').forEach((n) => { n.hidden = false; });",
  '}',
].join(' ');

/** Where each tab's schedule part is; the browser's zone, offered there, comes back to it. */
const ZONE_OFFER_FROM: Partial<Record<SettingsTab, 'fetch' | 'alerts' | 'zone'>> = { profile: 'fetch', notifications: 'alerts', general: 'zone' };

/** The one form every offer posts, from outside the forms it sits in (`form="browser-zone"`); the script fills in the zone. */
const BrowserZoneForm: FC<{ zone: string; from: 'fetch' | 'alerts' | 'zone' }> = ({ zone, from }) => (
  <form id="browser-zone" method="post" action="/settings/schedule" data-zone={zone} hidden>
    <input type="hidden" name="part" value="zone" />
    <input type="hidden" name="from" value={from} />
    <input type="hidden" name="timezone" value="" />
  </form>
);

/** "Use America/Chicago, your browser's zone" — hidden until the script finds the browser in another zone. */
const ZoneOffer: FC = () => (
  <span hidden data-zone-offer="">
    <Button type="submit" form="browser-zone" variant="secondary">
      {tRich('settings.useBrowserZone', {}, { zone: () => <span translate="no" data-browser-zone-name="" /> })}
    </Button>
  </span>
);

/** The hours of a schedule are the zone's: said once beside them, with the way to change it. */
const ZoneLine: FC<{ zone: string }> = ({ zone }) => (
  <div class="flex flex-wrap items-center gap-x-3 gap-y-1.5">
    <Hint>
      {tRich('settings.hoursInZone', {}, {
        zone: () => <span translate="no">{zone}</span>,
        link: (words) => (
          <a href="/settings?tab=general#timezone" class="font-medium text-accent-strong hover:text-accent-deep">
            {words}
          </a>
        ),
      })}
    </Hint>
    <ZoneOffer />
  </div>
);

const SearchScheduleForm: FC<{ view: ScheduleView }> = ({ view }) => {
  const { schedule: s, nextFetch } = view;
  return (
    <form method="post" action="/settings/schedule" class="space-y-3">
      <input type="hidden" name="part" value="fetch" />
      <div>
        <div class="text-label text-ink">{t('settings.checkForJobs')}</div>
        <Hint class="mt-0.5">
          {nextFetch ? t('settings.scheduleWithNext', { schedule: describeSchedule(s), next: nextFetch }) : describeSchedule(s)}
        </Hint>
      </div>
      {/* The line above already says the schedule; its controls wait behind one press while it is the default (#720). */}
      <Disclosure variant="quiet" summary={t('settings.changeSchedule')} open={!searchScheduleIsDefault(s)}>
      <div class="mt-3 space-y-3">
      <div class="flex flex-wrap items-end gap-3">
        <Field label={t('settings.howOften')} class="w-44">
          <Select name="fetchEvery">
            {FETCH_EVERY.map((e) => (
              <option value={e} selected={e === s.fetch.every}>
                {describeCadence(e)}
              </option>
            ))}
          </Select>
        </Field>
        <HourSelect name="fetchFrom" value={s.fetch.from} label={t('settings.from')} />
        <HourSelect name="fetchTo" value={s.fetch.to} label={t('settings.toInclusive')} />
      </div>
      <DayPills name="fetchDays" days={s.fetch.days} />
      <ZoneLine zone={view.zone} />
      <Hint>{t('settings.fetchNowIgnoresTheSchedule')}</Hint>
      <Button type="submit" variant="secondary">{t('settings.saveSchedule')}</Button>
      </div>
      </Disclosure>
    </form>
  );
};

/**
 * The daily summary's hours as up to MAX_DIGEST_HOURS time pickers instead of
 * 24 pills. Every picker posts `digestAt`; an empty one ("—") posts nothing the
 * route reads. Without a script all of them stand in sight; with one, the
 * empty ones fold behind "Add another time".
 */
const DigestTimes: FC<{ hours: readonly number[] }> = ({ hours }) => (
  <fieldset class="mt-2" data-digest-times>
    <legend class="sr-only">{t('settings.hoursTheScheduledMessagesGo')}</legend>
    <div class="flex flex-wrap items-end gap-2">
      {Array.from({ length: MAX_DIGEST_HOURS }, (_, i) => (
        <div data-digest-slot={hours[i] === undefined ? 'empty' : 'set'}>
          <Select name="digestAt" aria-label={t('settings.summaryTime', { n: i + 1 })} class="!w-28">
            {i > 0 && (
              <option value="" selected={hours[i] === undefined}>
                —
              </option>
            )}
            {HOURS.map((h) => (
              <option value={String(h)} selected={hours[i] === h}>
                {String(h).padStart(2, '0')}:00
              </option>
            ))}
          </Select>
        </div>
      ))}
      {/* A Button's own display beats [hidden], so the wrapper is what the script shows. */}
      <span data-add-time hidden>
        <Button type="button" variant="ghost" size="sm">
          {t('settings.addAnotherTime')}
        </Button>
      </span>
    </div>
  </fieldset>
);

const AlertTimingForm: FC<{ view: ScheduleView }> = ({ view }) => {
  const { schedule: s, held } = view;
  return (
    <form method="post" action="/settings/schedule" class="space-y-5">
      <input type="hidden" name="part" value="alerts" />
      <div data-ui="alert-modes">
        {held && (
          <Hint class="mb-2 text-warn">
            {/* The window is set in this section; any other reason is set elsewhere. */}
            {held.href === SCHEDULE_HREF
              ? t('settings.heldHere', { text: held.text })
              : tRich('settings.heldElsewhere', { text: held.text, action: held.action }, {
                  link: (words) => <a href={held.href} class="font-medium underline">{words}</a>,
                })}
          </Hint>
        )}
        <div class="grid gap-2 sm:grid-cols-3">
          {ALERT_MODES.map((mode) => (
            <Radio
              name="alertMode"
              value={mode}
              checked={mode === s.alerts.mode}
              title={t(`settings.alertMode.${mode}`)}
            >
              {t(`settings.alertMode.${mode}.body`)}
            </Radio>
          ))}
        </div>
        {/* The window belongs to one mode, so it shows under that mode alone (one :has()
            rule in layout.tsx). Hidden, its fields are still submitted; where :has() is
            missing it simply stays in sight, as before 2.40. */}
        <div class="mt-3 rounded-md bg-surface-overlay p-4" data-ui="alert-window">
          <div class="text-label text-ink">{t('settings.alertWindow')}</div>
          <Hint class="mt-0.5">{t('settings.theHoursAndTheDays')}</Hint>
          <div class="mt-3 flex flex-wrap items-end gap-3">
            <HourSelect name="alertFrom" value={s.alerts.from} label={t('settings.from')} />
            <HourSelect name="alertTo" value={s.alerts.to} label={t('settings.untilInclusive')} />
          </div>
          <DayPills name="alertDays" days={s.alerts.days} />
        </div>
      </div>

      {/* Its own block: these hours run every day, whichever alert mode is picked. */}
      <div class="border-t border-line pt-4">
        <div class="text-label text-ink">{t('settings.scheduledMessages')}</div>
        <Hint class="mt-0.5">
          {t('settings.scheduledMessagesHint', { first: String(s.alerts.digestAt[0] ?? 9).padStart(2, '0') })}
        </Hint>
        <DigestTimes hours={s.alerts.digestAt} />
      </div>
      <ZoneLine zone={view.zone} />
      <Button type="submit" variant="secondary">{t('settings.saveAlertTiming')}</Button>
    </form>
  );
};

/** The zone: typed or picked from the runtime's list (#572) — a city alone is read too (`time-zones.ts:readZone`). */
const TimeZoneForm: FC<{ view: ScheduleView }> = ({ view }) => (
  <form method="post" action="/settings/schedule" class="flex flex-wrap items-end gap-3">
    <input type="hidden" name="part" value="zone" />
    <Field label={t('settings.timeZone')} hint={t('settings.timeZoneHint')} class="w-full max-w-sm">
      {/* IANA zone ids: data, in every language. */}
      <Input type="text" name="timezone" value={view.zone} list="time-zones" autocomplete="off" spellcheck="false" translate="no" />
      <datalist id="time-zones">
        {view.zones.map((z) => (
          <option value={z} />
        ))}
      </datalist>
    </Field>
    <Button type="submit" variant="secondary">{t('common.save')}</Button>
    <ZoneOffer />
  </form>
);

/** The answer to "who does this, and does it cost me", in words above the table that proves it. */
const AiSummary: FC<{ plan: AiPlanRow[]; engines: AiEngineRow[]; billedMicro: number }> = ({ plan, engines, billedMicro }) => {
  const summary = planSummary(plan, (id) => engines.some((e) => e.id === id && e.ok));
  return (
    <div class="rounded-md bg-surface-overlay px-4 py-3">
      {summary && (
        <p class={`text-sm ${summary.notReady ? 'text-warn' : 'text-ink'}`}>
          {summary.lead}
          {summary.fallback && <> {summary.fallback}</>}
        </p>
      )}
      <p class={`text-note text-ink-muted ${summary ? 'mt-1' : ''}`}>
        {billedMicro > 0 ? t('settings.billedThisMonth', { amount: formatUsd(billedMicro) }) : t('settings.nothingBilledThisMonth')}
      </p>
    </div>
  );
};

/** Before applicants are read: what is in place and what is still the person's to do, worked out from the settings. */
const ScreeningReadiness: FC<{ screening: ScreeningSettings }> = ({ screening }) => {
  const items: { tone: 'ok' | 'warn' | 'todo'; text: string }[] = [
    { tone: 'ok', text: t('settings.readiness.retention', { n: screening.retentionDays }) },
    { tone: 'ok', text: t('settings.readiness.human') },
    screening.engineSubscription
      ? { tone: 'warn', text: t('settings.readiness.engineWarn', { engine: screening.engineLabel }) }
      : { tone: 'ok', text: t('settings.readiness.engineOk', { engine: screening.engineLabel }) },
    { tone: 'todo', text: t('settings.readiness.notice') },
  ];
  return (
    <div class="rounded-md bg-surface-overlay px-4 py-3">
      <div class="text-label text-ink">{t('settings.readiness.title')}</div>
      <ul class="mt-2 space-y-1.5">
        {items.map((item) => (
          <li class="flex items-start gap-2 text-note leading-5 text-ink">
            {item.tone === 'ok' && <MarkIcon kind="check" class="mt-0.5 text-ok" />}
            {item.tone === 'warn' && <Icon name="info" size={14} class="mt-0.5 text-warn" />}
            {item.tone === 'todo' && <Icon name="circle" size={14} class="mt-0.5 text-ink-faint" />}
            <span>{item.text}</span>
          </li>
        ))}
      </ul>
    </div>
  );
};

/** What each tab is for, in the order a person meets them: find, notify, track, prepare, then what supports it. */
const TAB_ICON = {
  profile: 'search',
  sources: 'radar',
  notifications: 'bell',
  applications: 'kanban',
  automation: 'send',
  ai: 'activity',
  general: 'settings',
  screening: 'users',
} as const satisfies Record<SettingsTab, IconName>;

export const SettingsPage: FC<SettingsProps> = ({
  fillResumeId,
  telegramEnabled,
  classifierMode,
  applicationTrackingEnabled,
  pipelineStages,
  staleApplicationsDigestEnabled,
  reapplyDays,
  dashboard,
  pack,
  updates,
  linkList,
  speech,
  loginItem,
  logs,
  sourceHealthAlerts,
  disabledSources,
  hnParserEnabled,
  sourceKeyRows,
  sourceGroups,
  fetchingEnabled,
  schedule,
  aiEngines,
  aiStatus,
  aiBudget,
  targets,
  profiles,
  activeProfile,
  reclassifyQuestion,
  availableTargets,
  resumes,
  screening,
  activeTab,
  flash,
  profileDraft,
  profileSent,
  telegramSent,
  discordSent,
  openSourceKeys,
}) => (
  <Layout title={t('nav.settings')} active="settings">
    <div class="w-full">
      <PageHeader title={t('nav.settings')}>
        {t(`settings.tabDesc.${activeTab}`)}
      </PageHeader>
      <Flash flash={flash} />

      <div class="lg:grid lg:grid-cols-[12rem_minmax(0,1fr)] lg:gap-10">
      {/* One nav, two shapes: a segmented row below lg, a sticky column of links from lg —
          a rule down its side, the current tab marked on it. Same URLs, same order. */}
      <nav
        aria-label={t('settings.settingsSections')}
        class="mb-6 inline-flex flex-wrap gap-0.5 rounded-lg border border-line bg-surface-overlay p-0.5 lg:sticky lg:top-0 lg:mb-0 lg:flex lg:flex-col lg:gap-0 lg:self-start lg:rounded-none lg:border-0 lg:border-l lg:bg-transparent lg:p-0"
      >
        {SETTINGS_TABS.map((tab) => (
          <a
            href={`/settings?tab=${tab}`}
            aria-current={tab === activeTab ? 'page' : undefined}
            class={`inline-flex items-center gap-2 rounded-[6px] px-3 py-1.5 text-note transition-colors duration-150 lg:-ml-px lg:rounded-none lg:border-l-2 lg:py-1.5 lg:pl-3 lg:text-sm ${
              tab === activeTab
                ? 'bg-surface-raised font-medium text-ink shadow-sm lg:border-accent-strong lg:bg-transparent lg:shadow-none'
                : 'text-ink-muted hover:text-ink lg:border-transparent lg:hover:border-line-strong'
            }`}
          >
            <Icon name={TAB_ICON[tab]} size={16} class={tab === activeTab ? 'text-accent-strong' : 'text-ink-faint'} />
            {t(`settings.tab.${tab}`)}
          </a>
        ))}
      </nav>

      <div class="min-w-0">
      {/* One raised surface a tab, its sections divided by hairlines (DESIGN.md, the
          One-Surface-Per-Region Rule). Sections are declared in one flow; activeTab
          picks which render. */}
      {/* overflow: clip, not hidden: it rounds the corners the same, and is no scroll box,
          so the search editor's save bar can stick to the bottom of the window. */}
      <Card flush class="divide-y divide-line !overflow-clip">
      {activeTab === 'profile' && (
      <Section id="schedule" title={t('settings.jobFetching')} desc={t('settings.savedChangesReachTheBackground')}>
        <ToggleRow
          label={t('settings.pipeline')}
          enabled={fetchingEnabled}
          action="/settings/fetching-toggle"
          onLabel={t('settings.running')}
          offLabel={t('settings.paused')}
          more={t('settings.thePipelineIsTheHourly')}
        >
          {t('settings.pausingStopsNewJobsAnd')}
        </ToggleRow>
        <div class="border-t border-line pt-5">
          <SearchScheduleForm view={schedule} />
        </div>
      </Section>
      )}

      {activeTab === 'profile' && (
      <Section id="searches" title={t('settings.searches')} desc={t('settings.searchesHint', { n: MAX_ACTIVE_PROFILES })}>
        {profiles.some((p) => p.running && p.blank) && profiles.every((p) => !p.running || p.blank) && (
          <Notice tone="warn">
            {resumes.length > 0 ? t('settings.everySearchEmpty.fill') : t('settings.everySearchEmpty.upload')}
          </Notice>
        )}
        <ul class="divide-y divide-line">
          {profiles.map((p) => (
            <li class="flex flex-wrap items-center gap-2 py-2 first:pt-0 last:pb-0">
              <span
                class={`h-1.5 w-1.5 shrink-0 rounded-full ${p.running ? 'bg-ok' : 'bg-line-strong'}`}
                aria-hidden="true"
              />
              {/* On a narrow screen the name takes its own line — the row's
                  four actions otherwise squeeze it down to "S…". */}
              <span class="min-w-0 basis-[calc(100%-1.5rem)] text-note text-ink sm:basis-0 sm:flex-1">
                <span class="block truncate">
                  <span translate="no" class={activeProfile?.id === p.id ? 'font-medium' : undefined}>{p.name}</span>
                  {p.primary && (
                    <span class="ml-1.5 text-meta text-ink-faint">{t('settings.searchPrimary')}</span>
                  )}
                  {p.blank && (
                    <span class="ml-1.5 text-meta text-warn">{t('settings.searchEmpty')}</span>
                  )}
                  {!p.running && !p.blank && (
                    <span class="ml-1.5 text-meta text-ink-faint">{t('settings.searchPaused')}</span>
                  )}
                  {activeProfile?.id === p.id && (
                    <span class="ml-1.5 text-meta text-accent-strong">{t('settings.searchEditing')}</span>
                  )}
                </span>
                {!p.blank && (
                  <span class="mt-0.5 block truncate text-meta text-ink-faint">
                    {p.line.roles && <span translate="no">{p.line.roles}</span>}
                    {p.line.roles && ' · '}
                    {p.line.skills && <span translate="no">{p.line.skills}</span>}
                    {p.line.skills && ' · '}
                    {p.line.place} · {p.line.fit}
                  </span>
                )}
              </span>
              <a
                href={`/settings?tab=profile&profile=${p.id}#edit`}
                class="text-note text-ink-muted underline-offset-2 hover:text-ink hover:underline"
              >
                {t('settings.edit')}
              </a>
              {!p.primary && (
                <ActionForm
                  action="/settings/profiles/active"
                  hidden={{ id: p.id, active: p.running ? '' : '1' }}
                >
                  <Button variant="secondary" size="sm" disabled={p.blank && !p.running}>
                    {p.running ? t('settings.pause') : t('settings.run')}
                  </Button>
                </ActionForm>
              )}
              {!p.primary && (
                <ActionForm action="/settings/profiles/activate" hidden={{ id: p.id }}>
                  <Button variant="secondary" size="sm" disabled={p.blank}>
                    {t('settings.makePrimary')}
                  </Button>
                </ActionForm>
              )}
              {!p.primary && (
                <ConfirmAction action="/settings/profiles/delete" hidden={{ id: p.id }} label={t('common.delete')} confirm={t('settings.deleteSearchConfirm')} />
              )}
            </li>
          ))}
        </ul>
        <ActionForm action="/settings/profiles/new">
          <Button variant="secondary">{t('settings.newSearch')}</Button>
        </ActionForm>
      </Section>
      )}

      {activeTab === 'profile' && (
      <Section
        id="edit"
        title={t('settings.profile')}
        desc={t('settings.oneAiCallScoresEvery')}
      >
        {activeProfile && !profiles.some((p) => p.id === activeProfile.id && p.running) && (
          <div class="rounded-md border border-line bg-surface-overlay px-3.5 py-2.5 text-note leading-5 text-ink-muted">
            {isBlankProfile(activeProfile) ? t('settings.editingPausedBlank') : t('settings.editingPaused')}
          </div>
        )}
        {/* A well inside the section: a tool that writes into the editor below, not a second card. */}
        {activeProfile && (
          <Card variant="subtle" id="fill">
            <div class="mb-1 text-entity text-ink">{t('settings.fillFromAResume')}</div>
            {resumes.length > 0 ? (
              <>
                <Hint>
                  {t('settings.aiDraftsTheFieldsBelow')}
                </Hint>
                <More class="mb-3 mt-1">
                  {t('settings.fillMoreRescanned')}
                </More>
                {/* The scan can take half a minute: the button goes quiet at once, so a second press sends nothing (#555). */}
                <form
                  method="post"
                  action={`/settings/profiles/${activeProfile.id}/fill-from-resume`}
                  class="flex flex-wrap items-center gap-2"
                  onsubmit={SUBMIT_ONCE}
                >
                  <Select
                    name="resumeId"
                    class="!w-auto min-w-0 max-w-full"
                    aria-label={t('settings.resumeToFillTheProfile')}
                  >
                    {resumes.map((r) => (
                      <option value={r.id} selected={fillResumeId !== undefined ? r.id === fillResumeId : r.isDefault} translate="no">
                        {resumeOption(r, r.scannedAt !== null)}
                      </option>
                    ))}
                  </Select>
                  <Button variant="violet">{t('settings.fillFromResume')}</Button>
                </form>
              </>
            ) : (
              <>
                <Hint>
                  {t('settings.fillPickAFile', { types: ACCEPTED_EXTENSIONS.join(', '), mb: MAX_UPLOAD_MB })}
                </Hint>
                <More class="mb-3 mt-1">
                  {t('settings.fillMoreFileNotKept')}
                </More>
                <form
                  method="post"
                  action={`/settings/profiles/${activeProfile.id}/fill-from-resume`}
                  enctype="multipart/form-data"
                  class="flex flex-wrap items-center gap-2"
                  onsubmit={SUBMIT_ONCE}
                >
                  <Input
                    type="file"
                    name="file"
                    required
                    accept={ACCEPTED_EXTENSIONS.join(',')}
                    aria-label={t('settings.resumeFile')}
                    class={`!w-auto min-w-0 max-w-full ${FILE_INPUT_CLASS}`}
                  />
                  <Button variant="violet">{t('settings.uploadFill')}</Button>
                </form>
              </>
            )}
          </Card>
        )}
        {activeProfile ? (
          <ProfileEditor
            profile={activeProfile}
            availableTargets={availableTargets}
            resumes={resumes}
            draft={profileDraft}
            sent={profileSent}
            reclassifyQuestion={reclassifyQuestion}
          />
        ) : (
          <Empty bare title={t('settings.noSearchSelected')}>
            {t('settings.theEditorOpensOneSearch')}
          </Empty>
        )}
      </Section>
      )}

      {activeTab === 'sources' && (
      <>
      <Section
        title={t('settings.jobSources')}
        desc={t('settings.switchAWholeSourceFamily')}
        more={t('settings.keepTheAggregatorsOnThey')}
      >
        <form method="post" action="/settings/sources" class="space-y-4">
          {/* Job boards first, then the user's own; the per-company platforms fold away:
              they are found from a company's address, and a closed group's pills still submit. */}
          {SOURCE_GROUP_ORDER.map((family) => {
            const g = sourceGroups.find((x) => x.family === family);
            if (!g) return null;
            const pills = (
              <div class="flex flex-wrap gap-1.5">
                {g.pills.map((p) =>
                  g.family === 'own' && p.companies === 0 && !disabledSources.includes(p.atsType) ? (
                    // Nothing of this kind exists yet, so a switch would switch nothing: the way to add one
                    // instead. The hidden field keeps the kind on when the form is saved.
                    <span class="inline-flex min-h-[32px] items-center gap-2 rounded-md border border-line px-2.5 text-note">
                      <input type="hidden" name="enabled" value={p.atsType} />
                      <span class="text-ink">{p.label}</span>
                      <a href={OWN_SOURCE_ADD[p.atsType] ?? '/companies'} class="font-medium text-accent-strong hover:text-accent-deep">
                        {t('settings.addOneOnCompanies')}
                      </a>
                    </span>
                  ) : (
                  <PillCheckbox name="enabled" value={p.atsType} checked={!disabledSources.includes(p.atsType)}>
                    {/* A vendor's or a board's name is data; a source of our own (a folder, a pasted posting) is worded. */}
                    <span translate={wordedSource(p.atsType) ? undefined : 'no'}>{p.label}</span>
                    <span data-ui="hint" class="text-meta text-ink-faint">
                      {p.locked ? (
                        <a href="#source-keys" class="text-warn hover:underline">
                          {t('settings.needsAKey')}
                        </a>
                      ) : p.atsType === 'HN_HIRING' && !hnParserEnabled ? (
                        <a href="/discovery" class="text-warn hover:underline">
                          {t('settings.parserOffOnDiscovery')}
                        </a>
                      ) : (
                        describeCount(p, g.family)
                      )}
                    </span>
                  </PillCheckbox>
                  ),
                )}
              </div>
            );
            return family === 'vendor' ? (
              <div class="border-t border-line pt-4">
                <Disclosure summary={g.title}>
                  <p data-ui="hint" class="mb-2 mt-1 text-meta leading-5 text-ink-faint">{g.caption}</p>
                  {pills}
                </Disclosure>
              </div>
            ) : (
              <div>
                <div class="text-label text-ink">{g.title}</div>
                <p data-ui="hint" class="mb-2 text-meta leading-5 text-ink-faint">{g.caption}</p>
                {pills}
              </div>
            );
          })}
          <Button variant="secondary">{t('settings.saveSources')}</Button>
        </form>
      </Section>
      <SourceKeysSection rows={sourceKeyRows} openSourceKeys={openSourceKeys} />
      </>
      )}

      {activeTab === 'notifications' && (
      <Section
        id="messages"
        title={t('settings.notifications')}
        desc={t('settings.telegramChatsAndDiscordWebhooks')}
      >
        {/* Same spacing and rule as the other tabs' toggle pairs: bare
            siblings here had the two rows touching, so the second row's
            button looked like it belonged to the first. */}
        <div class="space-y-5">
          <ToggleRow label={t('settings.alerts')} enabled={telegramEnabled} action="/settings/telegram-toggle">
            {t('settings.offSendsNothingToAny')}
          </ToggleRow>
          <div class="border-t border-line pt-5">
            <ToggleRow
              label={t('settings.sourceHealthAlerts')}
              enabled={sourceHealthAlerts}
              action="/settings/source-health-toggle"
              more={t('settings.aBoardUsuallyGoesQuiet')}
            >
              {t('settings.oneLineInTheDaily')}
            </ToggleRow>
          </div>
          <div class="border-t border-line pt-5">
            <ToggleRow
              label={t('settings.staleDigest')}
              enabled={staleApplicationsDigestEnabled}
              action="/settings/stale-digest-toggle"
            >
              {t('settings.aDailyNudgeForApplications')}
            </ToggleRow>
          </div>
          {/* Empty is the default and clears it: one form, one button. */}
          <form id="links" method="post" action="/settings/dashboard-url" class="border-t border-line pt-5">
            <div class="flex flex-wrap items-end gap-2">
              <Field label={t('settings.dashboardUrl')} hint={t('settings.dashboardUrlHint')} class="min-w-[16rem] flex-1">
                <Input
                  type="text"
                  inputmode="url"
                  name="url"
                  maxlength={2_000}
                  autocomplete="off"
                  spellcheck="false"
                  value={dashboard.url ?? ''}
                  placeholder={dashboard.here}
                  mono
                  translate="no"
                />
              </Field>
              <Button variant="secondary">{t('common.save')}</Button>
            </div>
            <More class="mt-1.5">{t('settings.dashboardUrlMore')}</More>
          </form>
        </div>
      </Section>
      )}

      {activeTab === 'notifications' && (
      <Section id="destinations" title={t('settings.whereAlertsGo')} desc={t('settings.whereAlertsGoDesc')}>
        {targets.length === 0 ? (
          <Empty bare title={t('settings.noTargetsYet')}>
            {t('settings.anAlertHasNowhereTo')}
          </Empty>
        ) : (
          /* Edge to edge of the surface: the table's header and hairlines are
             its own dividers, and its first column lines up with the section's text. */
          <div class="-mx-5 border-y border-line">
            <Table
              columns={[
                t('settings.name'),
                t('settings.channel'),
                t('settings.destination'),
                t('settings.lastUsed'),
                t('settings.activeColumn'),
                <span class="block text-right">{t('common.actions')}</span>,
              ]}
            >
              {targets.map((target) => (
                <Tr>
                  {/* The user's own name for it and the vendor: data. The destination is worded around its masked secret (notify/targets.ts). */}
                  <Td class="font-medium text-ink">
                    <span translate="no">{target.name}</span>
                  </Td>
                  <Td>
                    <Badge tone="neutral">
                      <span translate="no">{KIND_LABEL[target.kind]}</span>
                    </Badge>
                  </Td>
                  <Td class="font-mono text-meta text-ink-muted">{target.destination}</Td>
                  <Td class="whitespace-nowrap text-note text-ink-faint">
                    <When at={target.lastUsed} />
                  </Td>
                  <Td>
                    <ActionForm action={`/settings/targets/${target.id}/toggle`} hidden={{ on: target.active ? '0' : '1' }}>
                      {/* The badge shows the state; the button's name says the action and its
                          object — "Toggle" told a screen reader neither (audit A11Y-4). */}
                      <button
                        type="submit"
                        class="cursor-pointer rounded-full"
                        aria-label={t(target.active ? 'settings.target.disable' : 'settings.target.enable', { name: target.name })}
                        title={t(target.active ? 'settings.target.disable' : 'settings.target.enable', { name: target.name })}
                      >
                        <Badge tone={target.active ? 'ok' : 'neutral'}>
                          {target.active ? t('settings.active') : t('ui.disabled')}
                        </Badge>
                      </button>
                    </ActionForm>
                  </Td>
                  <Td>
                    <div class="flex justify-end gap-2">
                      <ActionForm action={`/settings/targets/${target.id}/test`}>
                        <Button size="sm" variant="secondary">
                          {t('settings.test')}
                        </Button>
                      </ActionForm>
                      <ConfirmAction action={`/settings/targets/${target.id}/delete`} label={t('common.delete')} confirm={t('settings.deleteThisTarget')} />
                    </div>
                  </Td>
                </Tr>
              ))}
            </Table>
          </div>
        )}

        {/* One way to connect at a time: each opens its own form under the row of buttons
            (the Add sources pattern on Companies), and none stands open by default. */}
        <div class="flex flex-wrap items-start gap-2">
          <Disclosure variant="button" summary={t('settings.addATelegramTarget')} open={Boolean(telegramSent)} class="contents">
            <div class="order-last basis-full rounded-md border border-line p-4">
              <form method="post" action="/settings/targets" class="grid gap-3 sm:grid-cols-2 sm:items-end">
                <input type="hidden" name="kind" value="telegram" />
                <Field label={t('settings.name')}>
                  <Input type="text" name="name" required placeholder={t('settings.myPhone')} value={telegramSent?.name} />
                </Field>
                {/* #561: where each value comes from, one sentence each; the address and the key are Telegram's, never translated. */}
                <Field
                  label={t('settings.chatId')}
                  hint={tRich('settings.chatIdHint', {}, {
                    url: () => (
                      <span class="break-all">
                        <Code>{'https://api.telegram.org/bot<token>/getUpdates'}</Code>
                      </span>
                    ),
                    key: () => <Code>{'"chat":{"id":'}</Code>,
                  })}
                >
                  <Input type="text" name="chatId" required placeholder="-100…" mono translate="no" value={telegramSent?.chatId} />
                </Field>
                <Field label={t('settings.botToken')} hint={t('settings.botTokenHint')} class="sm:col-span-2">
                  <Input
                    type="password"
                    name="botToken"
                    required
                    autocomplete="off"
                    placeholder="123456789:ABC…"
                    mono
                    translate="no"
                  />
                </Field>
                <div class="sm:col-span-2">
                  <Button>{t('settings.addTarget')}</Button>
                </div>
              </form>
              <Hint class="mt-3">{t('settings.applypackSendsATestMessage')}</Hint>
            </div>
          </Disclosure>
          <Disclosure variant="button" summary={t('settings.addADiscordWebhook')} open={Boolean(discordSent)} class="contents">
            <div class="order-last basis-full rounded-md border border-line p-4">
              <form method="post" action="/settings/targets" class="grid gap-3">
                <input type="hidden" name="kind" value="discord" />
                <Field label={t('settings.name')}>
                  <Input type="text" name="name" required placeholder="#job-alerts" translate="no" value={discordSent?.name} />
                </Field>
                <Field
                  label={t('settings.webhookUrl')}
                  more={t('settings.inDiscordServerSettingsIntegrations')}
                >
                  <Input
                    type="password"
                    name="webhookUrl"
                    required
                    autocomplete="off"
                    placeholder="https://discord.com/api/webhooks/…"
                    mono
                    translate="no"
                  />
                </Field>
                <div>
                  <Button>{t('settings.addWebhook')}</Button>
                </div>
              </form>
              <Hint class="mt-3">
                {t('settings.applypackPostsATestMessage')}
              </Hint>
            </div>
          </Disclosure>
        </div>
      </Section>
      )}

      {activeTab === 'notifications' && (
      <Section id="alerts" title={t('settings.sendAlerts')} desc={t('settings.sendAlertsDesc')}>
        <AlertTimingForm view={schedule} />
      </Section>
      )}

      {activeTab === 'applications' && (
      <Section title={t('settings.applicationTracking')}>
        <div class="space-y-5">
          <ToggleRow
            label={t('settings.tracking')}
            enabled={applicationTrackingEnabled}
            action="/settings/application-tracking-toggle"
          >
            {t('settings.theTrackingCardOnEach')}
          </ToggleRow>
          {/* A message, so it is switched where every message is; its state is said here too. */}
          <Hint>
            {tRich('settings.followUpsLine', { state: staleApplicationsDigestEnabled ? 'on' : 'off' }, {
              link: (words) => (
                <a href="/settings?tab=notifications#messages" class="font-medium text-accent-strong hover:text-accent-deep">
                  {words}
                </a>
              ),
            })}
          </Hint>
        </div>
      </Section>
      )}

      {activeTab === 'applications' && (
      <Section id="reapply" title={t('settings.reApplyWindow')} desc={t('settings.newPostingsAtACompany')}>
        <div>
          <form method="post" action="/settings/reapply" class="flex flex-wrap items-end gap-3">
            <Field label={t('settings.reapplySkipFor')} class="w-56">
              <Select name="days">
                <option value="" selected={reapplyDays === null}>
                  {t('settings.off')}
                </option>
                {REAPPLY_CHOICES.map((d) => (
                  <option value={String(d)} selected={reapplyDays === d}>
                    {t('settings.reapplyDays', { n: d })}
                  </option>
                ))}
              </Select>
            </Field>
            <Button variant="secondary">
              {t('common.save')}
            </Button>
          </form>
          <More class="mt-1.5">
            {t('settings.readFromTheApplicationsYou')}
          </More>
        </div>
      </Section>
      )}

      {activeTab === 'applications' && (
      <Section
        id="stages"
        title={t('settings.boardColumns')}
        desc={t('settings.appliedAndTheTwoClosed')}
      >
        <div>
          <ul class="divide-y divide-line">
            {pipelineStages.map((s, i) => {
              const work = pipelineStages.filter((x) => !x.fixed);
              const prevFixed = pipelineStages[i - 1]?.fixed ?? true;
              const nextFixed = pipelineStages[i + 1]?.fixed ?? true;
              return (
                <li class="flex flex-wrap items-center gap-2 py-2.5 first:pt-0 last:pb-0">
                  <span
                    class={`h-2 w-2 shrink-0 rounded-full ${dotClassFor(work, s.key)}`}
                    aria-hidden="true"
                  />
                  {s.fixed ? (
                    <>
                      <span class="min-w-0 flex-1 text-sm text-ink">{s.label}</span>
                      <span class="text-meta tabular-nums text-ink-faint">
                        {t('settings.stageJobs', { n: s.count })}
                      </span>
                      <Tag>{t('settings.fixed')}</Tag>
                    </>
                  ) : (
                    <>
                      <form
                        method="post"
                        action={`/settings/stages/${s.key}/rename`}
                        class="flex min-w-0 flex-1 items-center gap-1.5"
                      >
                        <Input
                          name="label"
                          value={s.label}
                          required
                          maxlength={MAX_STAGE_LABEL}
                          aria-label={t('settings.stage.rename', { label: s.label })}
                          class="max-w-[14rem]"
                        />
                        <Button variant="ghost" aria-label={t('settings.stage.saveName', { label: s.label })}>
                          {t('common.save')}
                        </Button>
                      </form>
                      <span class="text-meta tabular-nums text-ink-faint">
                        {t('settings.stageJobs', { n: s.count })}
                      </span>
                      <ActionForm action={`/settings/stages/${s.key}/move`} hidden={{ dir: 'up' }}>
                        <Button
                          size="sm"
                          variant="secondary"
                          disabled={prevFixed || undefined}
                          aria-label={t('settings.stage.moveUp', { label: s.label })}
                        >
                          ↑
                        </Button>
                      </ActionForm>
                      <ActionForm action={`/settings/stages/${s.key}/move`} hidden={{ dir: 'down' }}>
                        <Button
                          size="sm"
                          variant="secondary"
                          disabled={nextFixed || undefined}
                          aria-label={t('settings.stage.moveDown', { label: s.label })}
                        >
                          ↓
                        </Button>
                      </ActionForm>
                      {s.count === 0 && work.length > 1 ? (
                        <ConfirmAction
                          action={`/settings/stages/${s.key}/remove`}
                          label={t('common.delete')}
                          ariaLabel={t('settings.stage.delete', { label: s.label })}
                          confirm={t('settings.stage.deleteConfirm', { label: s.label })}
                        />
                      ) : (
                        <span class="text-meta text-ink-faint">
                          {s.count > 0 ? t('settings.moveJobsOutToDelete') : t('settings.lastColumn')}
                        </span>
                      )}
                    </>
                  )}
                </li>
              );
            })}
          </ul>
          {pipelineStages.filter((s) => !s.fixed).length < MAX_WORK_STAGES ? (
            <form
              method="post"
              action="/settings/stages/add"
              class="mt-4 flex flex-wrap items-center gap-2 border-t border-line pt-4"
            >
              <Input
                name="label"
                placeholder={t('settings.newColumnPlaceholder')}
                required
                maxlength={MAX_STAGE_LABEL}
                aria-label={t('settings.newColumnName')}
                class="max-w-[14rem]"
              />
              <Button>{t('settings.addColumn')}</Button>
            </form>
          ) : (
            <Hint class="mt-4 border-t border-line pt-4">
              {t('settings.columnLimit', { n: MAX_WORK_STAGES })}
            </Hint>
          )}
        </div>
      </Section>
      )}

      {activeTab === 'automation' && (
      <Section
        id="packs"
        title={t('settings.pack.title')}
        desc={t('settings.pack.descShort')}
        more={
          <>
            <p>{t('settings.pack.desc')}</p>
            <p>{t('settings.pack.more')}</p>
          </>
        }
      >
        <form method="post" action="/settings/pack" class="space-y-5">
          <Checkbox name="enabled" value="1" checked={pack.enabled}>
            {t('settings.pack.enabled')}
          </Checkbox>
          <Hint>{t('settings.pack.cost')}</Hint>
          <div class="border-t border-line pt-5">
            <h3 class="text-label text-ink">{t('settings.pack.whenTitle')}</h3>
            <div class="mt-3 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
              <Field label={t('settings.pack.minFit')} hint={t('settings.pack.minFitHint')}>
                <Input type="number" name="minFit" min={PACK_LIMITS.minFit.min} max={PACK_LIMITS.minFit.max} value={String(pack.minFit)} />
              </Field>
              <Field label={t('settings.pack.dailyLimit')} hint={t('settings.pack.dailyLimitHint')}>
                <Input type="number" name="dailyLimit" min={PACK_LIMITS.dailyLimit.min} max={PACK_LIMITS.dailyLimit.max} value={String(pack.dailyLimit)} />
              </Field>
              <Field label={t('settings.pack.maxAge')} hint={t('settings.pack.maxAgeHint')}>
                <Input type="number" name="maxAgeDays" min={PACK_LIMITS.maxAgeDays.min} max={PACK_LIMITS.maxAgeDays.max} value={String(pack.maxAgeDays)} />
              </Field>
              <Field label={t('settings.pack.letter')} hint={t('settings.pack.letterHint')}>
                <Select name="coverLetter">
                  {COVER_LETTER_MODES.map((mode) => (
                    <option value={mode} selected={pack.coverLetter === mode}>
                      {t(COVER_LETTER_LABEL[mode])}
                    </option>
                  ))}
                </Select>
              </Field>
            </div>
          </div>
          <div class="border-t border-line pt-5">
            <h3 class="text-label text-ink">{t('settings.pack.policyTitle')}</h3>
            <Hint class="mt-1">{t('settings.pack.policyHint')}</Hint>
            <div class="mt-3 flex flex-wrap gap-2">
              {POLICY_SECTIONS.map((section) => (
                <PillCheckbox name="sections" value={section} checked={pack.policy.sections.includes(section)}>
                  {t(POLICY_SECTION_LABEL[section])}
                </PillCheckbox>
              ))}
            </div>
            <div class="mt-4 flex flex-wrap items-end gap-x-6 gap-y-3">
              <Field label={t('settings.pack.maxBullets')} hint={t('settings.pack.maxBulletsHint')}>
                <Input type="number" name="maxBullets" min={PACK_LIMITS.maxBullets.min} max={PACK_LIMITS.maxBullets.max} value={String(pack.policy.maxBullets)} />
              </Field>
              <Checkbox name="keywords" value="1" checked={pack.policy.keywords}>
                {t('settings.pack.keywords')}
              </Checkbox>
              <Checkbox name="removals" value="1" checked={pack.policy.removals}>
                {t('settings.pack.removals')}
              </Checkbox>
            </div>
          </div>
          <Button variant="secondary">{t('common.save')}</Button>
        </form>
      </Section>
      )}

      {activeTab === 'ai' && (
      <>
      <Section
        title={t('settings.aiEngines')}
        desc={t('settings.inPriorityOrderTheFirst')}
        more={t('settings.anEngineIsAnAi')}
      >
        <div class="space-y-3">
          {/* settings-models.mjs redraws this block after a card saves: the table and the note read off it. */}
          <div data-ai-plan class="space-y-3">
            <AiSummary plan={aiStatus.plan} engines={aiEngines} billedMicro={aiBudget.billedThisMonthMicro} />
            <AiPlan plan={aiStatus.plan} />
            {aiStatus.billingNotes.map((note) => (
              <Notice tone="warn">{note}</Notice>
            ))}
          </div>
          {aiStatus.skipped.length > 0 && (
            <Notice tone="warn">
              {t('settings.enginesSkipped', { engines: aiStatus.skipped.join(', ') })}
            </Notice>
          )}
        </div>
        {/* The engines are rows of the section, a hairline between each — the
            priority badge says where each stands, so none needs a box. */}
        <EngineList engines={aiEngines} />
      </Section>

      <Section
        id="budget"
        title={t('settings.monthlyBudget')}
        desc={t('settings.aCeilingOnWhatThe')}
      >
        <form method="post" action="/settings/ai/budget" class="flex flex-wrap items-end gap-3">
          <Field
            label={t('settings.budgetForBilledCallsUsd')}
            hint={
              aiBudget.cents
                ? t('settings.budgetBilled', {
                    billed: formatUsd(aiBudget.billedThisMonthMicro),
                    budget: formatUsd(aiBudget.cents * 10_000),
                    percent: Math.round((aiBudget.billedThisMonthMicro / (aiBudget.cents * 10_000)) * 100),
                  })
                : t('settings.emptyNoBudgetAPlan')
            }
            class="w-72"
          >
            <Input type="number" name="budget" min="0" step="0.01" value={aiBudget.cents ? (aiBudget.cents / 100).toFixed(2) : ''} />
          </Field>
          <Button variant="secondary">{t('settings.saveBudget')}</Button>
        </form>
        <More>{t('settings.aWarningOnYourAlert')}</More>
        <CardLink href="/ai">{t('settings.whichModelDidWhatHow')}</CardLink>
      </Section>

      <Section
        title={t('settings.classifier')}
        desc={t('settings.whatEachFetchedJobCosts')}
      >
        <form method="post" action="/settings/classifier-mode" class="space-y-2">
          <Radio
            name="mode"
            value="single"
            checked={classifierMode === 'single'}
            title={t('settings.singleStage')}
          >
            {t('settings.everyJobGoesStraightTo')}
          </Radio>
          <Radio
            name="mode"
            value="two_stage"
            checked={classifierMode === 'two_stage'}
            title={t('settings.twoStageCheaper')}
          >
            {t('settings.aShortYesNoPrefilter')}
          </Radio>
          <div class="pt-2">
            <Button variant="secondary">{t('settings.saveMode')}</Button>
          </div>
        </form>
      </Section>
      </>
      )}

      {activeTab === 'general' && (
      <Section id="language" title={t('settings.language.title')} desc={t('settings.language.desc')}>
        <LanguageSettings />
      </Section>
      )}

      {activeTab === 'general' && (
      <Section id="timezone" title={t('settings.timeZone')} desc={t('settings.timeZoneDesc')}>
        <TimeZoneForm view={schedule} />
      </Section>
      )}

      {activeTab === 'general' && (
      <Section
        title={t('settings.resumes')}
        desc={t('settings.theResumesYouSendOut')}
      >
        <div>
          {resumes.length > 0 ? (
            <ul class="divide-y divide-line">
              {resumes.map((r) => (
                <li class="flex flex-wrap items-center gap-2 py-2.5 text-sm first:pt-0 last:pb-0">
                  <a
                    href={`/resumes/${r.id}`}
                    class="font-medium text-ink transition-colors duration-150 hover:text-accent-strong"
                    translate="no"
                  >
                    {r.name}
                  </a>
                  {r.isDefault && <Badge tone="ok">{t('settings.resumeDefault')}</Badge>}
                  {!r.scannedAt && <Badge tone="warn">{t('settings.notScanned')}</Badge>}
                </li>
              ))}
            </ul>
          ) : (
            <Empty bare title={t('settings.noResumesYet')}>
              {t('settings.aJobPageComparesAnd')}
            </Empty>
          )}
          <a href="/resumes" class="mt-3 inline-block text-note font-medium text-accent-strong hover:text-accent-deep">
            {t('settings.uploadManageResumes')}
          </a>
        </div>
      </Section>
      )}

      {activeTab === 'general' && loginItem.available && (
      <Section
        id="login"
        title={t('settings.startWithThisComputer')}
      >
        <ToggleRow
          label={t('settings.startApplypackWhenILog')}
          enabled={loginItem.on}
          action="/settings/login-item"
          onLabel={t('settings.startsAtLogin')}
        >
          {t('settings.applypackSearchesOnlyWhileIt')}
        </ToggleRow>
        <Hint>
          {tRich(loginItem.on ? 'settings.login.on' : 'settings.login.off', { kind: loginItem.kind ?? '' }, {
            file: () => (
              <span class="break-all font-mono text-meta" translate="no">
                {loginItem.file}
              </span>
            ),
          })}
        </Hint>
        <Hint>{t('settings.login.env')}</Hint>
      </Section>
      )}

      {activeTab === 'general' && (
      <Section id="updates" title={t('settings.updates')} desc={t('settings.updatesDesc', { version: updates.current })}>
        <ToggleRow
          label={t('settings.newVersions')}
          enabled={updates.enabled}
          action="/settings/update-check-toggle"
          onLabel={t('settings.checkingWeekly')}
          offLabel={t('settings.off')}
          more={t('settings.oneRequestAWeekTo')}
        >
          {t('settings.sayInTheSidebarWhen')}
        </ToggleRow>
        {updates.enabled && updates.checkedAt && <UpdateLine {...updates} checkedAt={updates.checkedAt} />}
      </Section>
      )}

      {activeTab === 'general' && (
      <Section id="links" title={t('settings.links')} desc={t('settings.linksDesc')}>
        <ToggleRow
          label={t('settings.links.list')}
          enabled={linkList.enabled}
          action="/settings/link-list-toggle"
          onLabel={t('settings.checkingWeekly')}
          offLabel={t('settings.off')}
          more={tRich('settings.links.more', {}, {
            list: () => (
              <a href={LINK_LIST_HOME} target="_blank" rel="noopener" class="underline" translate="no">
                {LINK_LIST_NAME}
              </a>
            ),
          })}
        >
          {t('settings.links.hint')}
        </ToggleRow>
        {linkList.enabled && linkList.state && (
          <Hint>{t('settings.links.state', { n: linkList.state.count, at: formatDate(linkList.state.fetchedAt), checked: formatDate(linkList.state.checkedAt) })}</Hint>
        )}
      </Section>
      )}

      {activeTab === 'general' && speechShown(speech) && (
      <Section id="speech" title={t('speech.model')} desc={t('speech.settingsDesc')}>
        <div class="flex flex-wrap items-center justify-between gap-3">
          <p class="text-sm text-ink">
            {t(speech.status === 'installed' ? 'speech.installed' : speech.status === 'downloading' ? 'speech.downloadingNow' : 'speech.partly', { mb: PACK_MB })}
          </p>
          {speech.status !== 'downloading' && (
            <ConfirmAction action="/practice/speech/remove" label={t('speech.remove')} confirm={t('speech.removeConfirm')} variant="danger" />
          )}
        </div>
      </Section>
      )}

      {activeTab === 'general' && (
      <Section id="logs" title={t('settings.logs')} desc={t('settings.logsDesc')}>
        {logs.file === null ? (
          <Hint>{t('settings.logs.elsewhere')}</Hint>
        ) : (
          <>
            <Hint>
              {t('settings.logs.file')}{' '}
              <span class="break-all font-mono text-meta" translate="no">
                {logs.file}
              </span>
            </Hint>
            {logs.lines.length === 0 ? (
              <Hint>{t('settings.logs.empty')}</Hint>
            ) : (
              <Disclosure variant="quiet" summary={t('settings.logs.last', { n: logs.lines.length })}>
                <pre class="mt-2 max-h-96 overflow-auto whitespace-pre-wrap break-all rounded-md bg-surface-overlay p-3 font-mono text-meta text-ink" lang="en" translate="no">
                  {logs.lines.join('\n')}
                </pre>
              </Disclosure>
            )}
          </>
        )}
      </Section>
      )}

      {activeTab === 'screening' && (
      <Section
        title={t('settings.employerMode')}
        desc={t('settings.theOtherSideOfThe')}
      >
        <ToggleRow
          label={t('settings.employerMode')}
          enabled={screening.enabled}
          action="/settings/employer-mode-toggle"
          more={t('settings.aScreeningIsOnePosition')}
        >
          {screening.enabled
            ? tRich('settings.employerHintOpen', {}, {
                link: (words) => (
                  <a href="/screen" class="font-medium text-accent-strong hover:text-accent-deep">
                    {words}
                  </a>
                ),
              })
            : screening.screenings > 0
              ? t('settings.employerHintHidden', { n: screening.screenings })
              : t('settings.employerHint')}
        </ToggleRow>
        <ScreeningReadiness screening={screening} />
      </Section>
      )}

      {activeTab === 'screening' && (
      <Section title={t('settings.retention')} desc={t('settings.applicantsFilesAndEveryVerdict')}>
        <div>
          <form method="post" action="/settings/screening-retention" class="flex flex-wrap items-end gap-3">
            <Field label={t('settings.keepAScreeningFor')} hint={t('settings.retentionHint')}>
              <Select name="days" class="!w-56">
                {retentionChoices(screening.retentionDays, { min: screening.retentionMin, max: screening.retentionMax }).map((d) => (
                  <option value={String(d)} selected={d === screening.retentionDays}>
                    {t('settings.retentionOption', { n: d, recommended: d === screening.retentionDefault ? 'yes' : 'no' })}
                  </option>
                ))}
              </Select>
            </Field>
            <Button variant="secondary">{t('common.save')}</Button>
          </form>
          <Hint class="mt-3">
            {t('settings.theWeeklyCleanupDeletesWhat')}
          </Hint>
        </div>
      </Section>
      )}

      {activeTab === 'screening' && (
      <Section title={t('settings.whichEngineReadsApplicants')} desc={t('settings.everyScreeningCallGoesTo')}>
        <div>
          <p class="text-sm text-ink">
            {tRich('settings.answersScreeningNow', { engine: screening.engineLabel }, {
              b: (words) => (
                <span class="font-medium" translate="no">
                  {words}
                </span>
              ),
            })}{' '}
            {screening.engineSubscription ? (
              <Badge tone="warn" class="ml-2">
                {t('settings.personalSubscription')}
              </Badge>
            ) : (
              <Badge tone="ok" class="ml-2">
                {t('settings.apiOrLocal')}
              </Badge>
            )}
          </p>
          <Hint class="mt-2">{t('settings.changeWhoTakesScreening')}</Hint>
          <More class="mt-1">
            {screening.engineSubscription ? t('settings.aCliOnAPersonal') : t('settings.anApiOrALocal')}
          </More>
        </div>
      </Section>
      )}

      {activeTab === 'screening' && (
      <Section title={t('settings.noticeForApplicants')} desc={t('settings.noticeDesc')} more={t('settings.pasteItIntoThePosting')}>
        {/* The notice and the legal note are legal texts (screening/notice.ts): English in every language.
            The action stays in sight; the texts themselves open on demand. */}
        <div class="flex flex-wrap items-center gap-3">
          <Button variant="secondary" size="sm" type="button" data-copy={screening.notice}>
            {t('settings.copyNotice')}
          </Button>
        </div>
        <Disclosure summary={t('settings.previewNotice')}>
          <pre class="mt-3 whitespace-pre-wrap rounded-md bg-surface-overlay p-3 font-sans text-note leading-5 text-ink" lang="en">{screening.notice}</pre>
        </Disclosure>
        <div class="border-t border-line pt-4">
          <Disclosure summary={t('settings.whatThisMeansLegally')}>
            <Hint class="mt-2">{t('settings.notLegalAdviceTheFacts')}</Hint>
            <p class="mt-2 text-sm leading-6 text-ink-muted" lang="en">
              {screening.legalNote}
            </p>
          </Disclosure>
        </div>
      </Section>
      )}
      </Card>
      </div>
      </div>
    </div>
    {ZONE_OFFER_FROM[activeTab] && (
      <>
        <BrowserZoneForm zone={schedule.zone} from={ZONE_OFFER_FROM[activeTab]} />
        <script type="module" dangerouslySetInnerHTML={{ __html: BROWSER_ZONE_JS }} />
      </>
    )}
    <script dangerouslySetInnerHTML={{ __html: SETTINGS_JS }} />
    <script type="module" dangerouslySetInnerHTML={{ __html: "import { wireCopy } from '/static/copy.mjs'; wireCopy(document);" }} />
    <script type="module" dangerouslySetInnerHTML={{ __html: MODELS_BOOT }} />
  </Layout>
);

/** Where a kind of the user's own sources is added: a folder has its card on Companies; a feed or a careers page is pasted into "Watch specific companies". */
const OWN_SOURCE_ADD: Record<string, string> = { FOLDER: '/companies#folders' };

/** The Job sources grid's order: whole boards first, then what the user brought, then the per-company platforms, folded. */
const SOURCE_GROUP_ORDER = ['aggregator', 'own', 'vendor'] as const satisfies readonly SourceGroup['family'][];

/** One keyed source on the Sources tab (ADR 0034): where each field comes from, never what it is. */
export interface SourceKeyRow {
  source: string;
  label: string;
  /** One sentence: what this source adds that the free ones do not. */
  what: string;
  /** When a user actually needs it — and by omission, when they do not. */
  worthIt: string;
  /** What the vendor asks in return, in the user's words. */
  cost: string;
  signupUrl: string;
  signupLabel: string;
  /** Free access, but the vendor's own terms — shown so the user knows what they agreed to. */
  terms: string;
  termsUrl: string;
  /** True when every field is in place: the source is usable. */
  ready: boolean;
  fields: { field: string; label: string; envVar: string; origin: 'db' | 'env' | 'none'; masked: string }[];
}

const SourceKeysSection: FC<{ rows: SourceKeyRow[]; openSourceKeys?: string }> = ({ rows, openSourceKeys }) => (
  <Section
    id="source-keys"
    title={t('settings.extraSourcesAFreeAccount')}
    desc={t('settings.twoWiderSourcesEachBehind')}
  >
    {/* A divider between the vendors — not a bordered box inside the section. */}
    <div class="divide-y divide-line">
      {rows.map((r) => (
        <div class="py-4 first:pt-0 last:pb-0">
          <div class="flex flex-wrap items-baseline gap-x-2 gap-y-1">
            <span class="text-entity text-ink" translate="no">
              {r.label}
            </span>
            <Badge tone={r.ready ? 'ok' : 'neutral'}>{r.ready ? t('settings.ready') : t('settings.notSetUp')}</Badge>
          </div>
          <p data-ui="hint" class="mt-1 text-sm leading-5 text-ink-muted">{r.what}</p>
          <More summary={t('settings.whenItIsWorthIt')} class="mt-1">
            <p>
              <span class="font-medium text-ink-muted">{t('settings.worthItIf')}</span> {r.worthIt}
            </p>
            <p>
              <span class="font-medium text-ink-muted">{t('settings.inExchange')}</span> {r.cost}
            </p>
          </More>
          <p class="mt-1.5 text-note leading-5">
            <a href={r.signupUrl} target="_blank" rel="noopener" class="text-accent-strong hover:underline">
              {r.signupLabel}
            </a>
            <span class="text-ink-faint"> · </span>
            <a href={r.termsUrl} target="_blank" rel="noopener" class="text-ink-muted hover:underline">
              {r.terms}
            </a>
          </p>
          {/* The fields open on demand: a source nobody uses shows what it is and how to get it, not four empty inputs.
              One form takes both values with one Save, and the card stays open after it to say what came of it (#561). */}
          <Disclosure summary={r.ready ? t('settings.changeKeys') : t('settings.connectSource', { source: r.label })} open={r.source === openSourceKeys} class="mt-2">
            <form method="post" action="/settings/sources/key" class="mt-2.5 space-y-2.5">
              <input type="hidden" name="source" value={r.source} />
              {r.fields.map((f) => (
                <div class="flex flex-wrap items-end gap-2">
                  <div class="flex min-w-[9rem] flex-col gap-1 text-meta text-ink-muted">
                    {/* The vendor's own name for the field, as its sign-up page writes it. */}
                    <span class="font-medium text-ink" translate="no">
                      {f.label}
                    </span>
                    {f.origin === 'db' && (
                      <span>
                        <Badge tone="ok">{t('settings.saved')}</Badge>{' '}
                        <span class="font-mono" translate="no">
                          {f.masked}
                        </span>
                      </span>
                    )}
                    {f.origin === 'env' && <Badge tone="neutral">{t('settings.fromEnv')}</Badge>}
                    {f.origin === 'none' && (
                      <span class="text-ink-faint" translate="no">
                        {f.envVar}
                      </span>
                    )}
                  </div>
                  <Input
                    type="password"
                    name={f.field}
                    autocomplete="off"
                    spellcheck="false"
                    aria-label={t('settings.sourceKeyField', { source: r.label, field: f.label })}
                    placeholder={f.origin === 'db' ? t('settings.pasteANewOneTo') : t('settings.pasteItHere')}
                    mono
                    class="min-w-[14rem] flex-1"
                  />
                  {/* Its own form's button (below), so Enter in a field saves instead of removing. */}
                  {f.origin === 'db' && (
                    <Button size="sm" variant="danger" form={`source-key-${r.source}-${f.field}`}>
                      {t('common.remove')}
                    </Button>
                  )}
                </div>
              ))}
              <Button variant="secondary">{t('common.save')}</Button>
            </form>
            {r.fields
              .filter((f) => f.origin === 'db')
              .map((f) => (
                <form id={`source-key-${r.source}-${f.field}`} method="post" action="/settings/sources/key" hidden>
                  <input type="hidden" name="source" value={r.source} />
                  <input type="hidden" name="field" value={f.field} />
                  <input type="hidden" name="clear" value="1" />
                </form>
              ))}
          </Disclosure>
          <Hint class="mt-2">
            {r.ready
              ? t('settings.readyAddItOnCompanies')
              : t('settings.onceBothValuesAreSaved')}
          </Hint>
        </div>
      ))}
    </div>
  </Section>
);

/**
 * Paste-a-credential row (ADR 0027). The field is always empty: a stored key
 * is only ever described (last four characters, where it came from), so the
 * page can never hand the secret back or have a mask saved over the real one.
 * A well inside the engine's row: the credential is one group of controls.
 */
const EngineKeyRow: FC<{ engine: AiEngineRow }> = ({ engine: e }) => {
  // A login-token engine names its credential a token, every other one a key: each wording is a message of its own.
  const token = e.keyEnvVar?.endsWith('_TOKEN') ?? false;
  const envVar = e.keyEnvVar ?? '';
  return (
    <Card variant="subtle" class="mt-3">
      <div class="flex flex-wrap items-center gap-2">
        <span class="text-label text-ink">{token ? t('settings.accessToken') : t('settings.apiKey')}</span>
        {e.keySource === 'db' && (
          <>
            <Badge tone="ok">{t('settings.saved')}</Badge>
            <span class="font-mono text-meta text-ink-muted" translate="no">
              {e.maskedKey}
            </span>
          </>
        )}
        {e.keySource === 'env' && <Badge tone="neutral">{t('settings.fromEnv')}</Badge>}
        {e.keySource === 'db' && (
          <ConfirmAction
            action="/settings/ai/key"
            hidden={{ provider: e.id, clear: '1' }}
            label={t('common.remove')}
            confirm={t(token ? 'settings.removeSavedToken' : 'settings.removeSavedKey', { engine: e.label })}
            class="ml-auto"
          />
        )}
      </div>
      <form method="post" action="/settings/ai/key" class="mt-2.5 flex flex-wrap items-end gap-2">
        <input type="hidden" name="provider" value={e.id} />
        <Input
          type="password"
          name="key"
          required
          autocomplete="off"
          spellcheck="false"
          aria-label={t(token ? 'settings.engineToken' : 'settings.engineKey', { engine: e.label })}
          placeholder={e.keySource === 'db' ? t('settings.pasteANewOneTo') : t('settings.pasteItHere')}
          mono
          class="min-w-[16rem] flex-1"
        />
        <Button variant="secondary">
          {t('common.save')}
        </Button>
      </form>
      <Hint class="mt-2">
        {e.keySource === 'db'
          ? t('settings.keySavedInDatabase', { envVar })
          : e.keySource === 'env'
            ? t('settings.keyReadFromEnv', { envVar })
            : e.server?.local
              ? t('settings.aServerOnThisMachine')
              : t('settings.keyStoredInDatabase', { envVar })}
      </Hint>
    </Card>
  );
};

/**
 * Where the OpenAI-compatible engine sends its calls (TASKS S1): OpenAI, or
 * any server that speaks /v1/chat/completions — Ollama, LM Studio, vLLM, a
 * proxy. Stored in the database like a key, so a local model needs no .env
 * edit; the address decides whether the key row matters at all.
 */
const EngineServerRow: FC<{ server: EngineServer }> = ({ server }) => (
  <Card variant="subtle" class="mt-3">
    <div class="flex flex-wrap items-center gap-2">
      <span class="text-label text-ink">{server.label}</span>
      <Badge tone="neutral">{server.stored ? t('settings.saved') : server.fromEnv ? t('settings.fromEnv') : t('settings.builtInAddress')}</Badge>
      {server.local && <Badge tone="ok">{t('settings.onThisMachineNoKey')}</Badge>}
      {server.stored && (
        <ActionForm action={server.action} hidden={{ clear: '1' }} class="ml-auto">
          <Button
            size="sm"
            variant="secondary"
            title={server.fromEnv ? t('settings.forgetThisAddress', { envVar: server.envVar }) : t('settings.forgetForDefault')}
          >
            {server.fromEnv ? t('settings.useEnv') : t('settings.useDefault')}
          </Button>
        </ActionForm>
      )}
    </div>
    <form method="post" action={server.action} class="mt-2.5 flex flex-wrap items-end gap-2">
      <Input
        type="text"
        inputmode="url"
        name="baseUrl"
        required
        autocomplete="off"
        spellcheck="false"
        aria-label={server.label}
        value={server.value}
        mono
        class="min-w-[16rem] flex-1"
      />
      <Button variant="secondary">
        {t('common.save')}
      </Button>
    </form>
    <Hint class="mt-2">{server.hint}</Hint>
    {server.more && <More class="mt-1">{server.more}</More>}
    {server.context && (
      <form id={LOCAL_WINDOW_ID} method="post" action={server.action} class="mt-3 flex flex-wrap items-end gap-2">
        <Field
          label={t('settings.contextWindow')}
          hint={t('settings.roomForThePromptAnd')}
        >
          <Select name="contextTokens" class="w-auto">
            {server.context.choices.map((n) => (
              <option value={String(n)} selected={n === server.context!.value}>
                {t('settings.contextTokens', { k: n / 1024 })}
              </option>
            ))}
          </Select>
        </Field>
        <Button variant="secondary">
          {t('settings.saveWindow')}
        </Button>
      </form>
    )}
  </Card>
);

/**
 * One engine: a row of the AI engines section, not a card of its own. The
 * section draws the hairline between engines, so nothing inside one draws
 * another — a rule above the model pickers would read as the next engine.
 */
/**
 * The engines as rows of the section, a hairline between each. One nobody chose
 * and that cannot run here waits behind one press (#720); with none in sight
 * that can run, those stand open — they are the way out.
 */
const EngineList: FC<{ engines: AiEngineRow[] }> = ({ engines }) => {
  const { shown, folded, open } = splitEngines(engines);
  return (
    <>
      <div class="divide-y divide-line border-t border-line">
        {shown.map((e) => (
          <AiEngine engine={e} />
        ))}
      </div>
      {folded.length > 0 && (
        <Disclosure variant="button" summary={t('settings.otherEngines', { n: folded.length })} open={open} class="border-t border-line pt-4">
          <div class="mt-2 divide-y divide-line">
            {folded.map((e) => (
              <AiEngine engine={e} />
            ))}
          </div>
        </Disclosure>
      )}
    </>
  );
};

const AiEngine: FC<{ engine: AiEngineRow }> = ({ engine: e }) => (
  <Card variant="flat" class={`py-5 last:pb-0 ${e.enabled || e.lastResort ? '' : 'opacity-75'}`}>
    <div class="flex flex-wrap items-center gap-2">
      {e.enabled && <Badge tone="neutral">#{e.position + 1}</Badge>}
      <span class="text-entity text-ink" translate="no">
        {e.label}
      </span>
      <Badge tone={e.ok ? 'ok' : 'neutral'}>{e.ok ? t('settings.available') : t('settings.notDetected')}</Badge>
      {e.trouble && (e.enabled || e.lastResort) && <Badge tone="danger">{t('settings.callsFailing')}</Badge>}
      {e.lastResort && <Badge tone="warn">{t('settings.lastResort')}</Badge>}
      <Badge tone={BILLING_TONE[e.billing]}>{billingWords(e.billing)}</Badge>
      <div class="ml-auto flex flex-wrap justify-end gap-2">
        {e.enabled && e.position > 0 && (
          <ActionForm action="/settings/ai/move" hidden={{ provider: e.id }}>
            <Button size="sm" variant="secondary" title={t('settings.moveOneStepUpThe')}>
              {t('settings.priority')}
            </Button>
          </ActionForm>
        )}
        <ActionForm action="/settings/ai/test" hidden={{ provider: e.id }}>
          <Button size="sm" variant="violet" title={t('settings.runATinyLiveCall')}>
            {t('settings.test')}
          </Button>
        </ActionForm>
        {e.canToggle && (
          <ActionForm action="/settings/ai/enable" hidden={{ provider: e.id, on: e.enabled ? '0' : '1' }}>
            <Button size="sm" variant="secondary">
              {e.enabled ? t('ui.disable') : t('ui.enable')}
            </Button>
          </ActionForm>
        )}
      </div>
    </div>
    {/* The live state stays in sight; what the engine is sits one press away. */}
    <Hint class="mt-1.5">{e.detail}</Hint>
    {e.trouble && (e.enabled || e.lastResort) && (
      <Notice tone="warn" role="status" class="mt-2">
        {e.trouble}
      </Notice>
    )}
    <More summary={t('settings.whatThisEngineIs')} class="mt-1">
      {e.desc}
    </More>
    {e.lastResort && (
      <Hint class="mt-1.5 text-warn">
        {t('settings.noEngineInTheList')}
      </Hint>
    )}
    {!e.canToggle && (
      <Hint class="mt-1.5">{t('settings.theOnlyEngineInThe')}</Hint>
    )}
    {/* An engine that answers keeps its address and key in sight; one that does not
        shows them on demand — a row of empty key fields read as setup to finish. */}
    {(e.server || e.keyEnvVar) &&
      (e.enabled || e.lastResort ? (
        <>
          {e.server && <EngineServerRow server={e.server} />}
          {e.keyEnvVar && <EngineKeyRow engine={e} />}
        </>
      ) : (
        <Disclosure summary={t('settings.connection')} class="mt-2">
          {e.server && <EngineServerRow server={e.server} />}
          {e.keyEnvVar && <EngineKeyRow engine={e} />}
        </Disclosure>
      ))}
    {/* What an engine is set to answer with folds away: the card's first glance is
        whether it runs and where it stands; the models and tasks open on demand. */}
    {(e.enabled || e.lastResort) && (
      <Disclosure summary={t('settings.modelsAndTasks', { tasks: e.enabled ? 'yes' : 'no' })} class="mt-3">
        <form
          method="post"
          action="/settings/ai/models"
          data-model-form
          class="mt-3"
        >
          <input type="hidden" name="provider" value={e.id} />
          {e.freeTextModels && e.options.length > 0 && (
            <datalist id={`models-${e.id}`}>
              {e.options.map((m) => (
                <option value={m} />
              ))}
            </datalist>
          )}
          <div class="grid grid-cols-[repeat(auto-fit,minmax(min(19.5rem,100%),1fr))] gap-3">
          <Field label={t('settings.classifierModel')} hint={t('settings.scoresEveryFetchedJobKeep')}>
            <ModelPicker
              name="classifier"
              value={e.classifierModel}
              fallback={e.classifierDefault}
              options={e.options}
              freeText={e.freeTextModels}
              list={e.freeTextModels && e.options.length > 0 ? `models-${e.id}` : undefined}
            />
          </Field>
          <Field label={t('settings.resumeModel')} hint={t('settings.resumeScanMatchAndVerification')}>
            <ModelPicker
              name="resume"
              value={e.resumeModel}
              fallback={e.resumeDefault}
              options={e.options}
              freeText={e.freeTextModels}
              list={e.freeTextModels && e.options.length > 0 ? `models-${e.id}` : undefined}
            />
          </Field>
          <Field label={t('settings.coverLetterModel')} hint={t('settings.writingQualityNotAnalysis')}>
            <ModelPicker
              name="cover"
              value={e.coverModel}
              fallback={e.coverDefault}
              options={e.options}
              freeText={e.freeTextModels}
              list={e.freeTextModels && e.options.length > 0 ? `models-${e.id}` : undefined}
            />
          </Field>
          {e.id === 'claude_code' && /haiku/.test(e.resumeModel || e.resumeDefault) && (
            <Hint class="col-span-full">
              {t('settings.measured20260905On')}
            </Hint>
          )}
          </div>
          <div class="mt-3 flex items-center gap-3">
            {/* The no-JS path: settings-models.mjs hides this and saves on change. */}
            <Button size="sm" variant="secondary" data-save-button>
              {t('settings.saveModels')}
            </Button>
            <span
              class="text-meta text-ink-faint"
              data-save-status
              role="status"
              aria-live="polite"
            ></span>
          </div>
        </form>
        {e.enabled && <EngineTasks engine={e} />}
      </Disclosure>
    )}
  </Card>
);

/** The tasks an engine takes (ADR 0060): every box ticked until the user narrows it. */
const EngineTasks: FC<{ engine: AiEngineRow }> = ({ engine: e }) => (
  <>
  <form method="post" action="/settings/ai/tasks" data-model-form class="mt-4">
    <input type="hidden" name="provider" value={e.id} />
    <fieldset>
      <legend class="text-label text-ink">
        {t('settings.tasksItTakes')}
        {/* Two engines, two groups with the same boxes: a screen reader hears which engine each belongs to (#415). */}
        <span class="sr-only" translate="no">
          {' — '}
          {e.label}
        </span>
      </legend>
      <div class="mt-2 flex flex-wrap gap-2">
        {e.tasks.map((task) =>
          task.offered ? (
            <PillCheckbox name="tasks" value={task.id} checked={task.taken}>
              {task.label}
            </PillCheckbox>
          ) : (
            <PillCheckbox name="tasks" value={task.id} disabled>
              {task.label}
            </PillCheckbox>
          ),
        )}
      </div>
    </fieldset>
    <Hint class="mt-2">
      {t('settings.tasksHint')}
      {e.tasks.some((task) => !task.offered) && <> {t('settings.tasksNoWebCheck')}</>}
    </Hint>
    {e.misfits.map((line) => (
      <Hint class="mt-1.5 text-warn">{line}</Hint>
    ))}
    <div class="mt-3 flex items-center gap-3">
      <Button size="sm" variant="secondary" data-save-button>
        {t('settings.saveTasks')}
      </Button>
      <span class="text-meta text-ink-faint" data-save-status role="status" aria-live="polite"></span>
    </div>
  </form>
  {e.trial && <EngineTrial id={e.id} trial={e.trial} />}
  </>
);

/**
 * How well this engine scores the user's own postings (#412): a sample read
 * again on its classifier model, beside the scores on record, and the last
 * result. Scoring alone — the one task whose answers are on record to compare.
 */
const EngineTrial: FC<{ id: string; trial: TrialView }> = ({ id, trial }) => (
  <div class="mt-4 border-t border-line pt-4">
    <h4 class="text-label text-ink">{t('trial.title')}</h4>
    <Hint class="mt-1">
      {trial.model === null ? t('trial.whatNoModel', { max: TRIAL_SIZE }) : t('trial.what', { max: TRIAL_SIZE, model: trial.model })}
    </Hint>
    <div class="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-2">
      <ActionForm action="/settings/ai/trial" hidden={{ provider: id }} once>
        <Button size="sm" variant="secondary" disabled={!trial.ready}>
          {t('trial.button')}
        </Button>
      </ActionForm>
      <span data-ui="hint" class="text-meta text-ink-faint">
        {trial.note}
      </span>
    </div>
    {trial.last && (
      <p class="mt-2.5 text-note text-ink-muted">
        <span class="text-ink">{t('trial.last')}</span> <When at={trial.last.at} />: {trial.last.text}
      </p>
    )}
    <More class="mt-1">{t('trial.more')}</More>
  </div>
);

/** Closed families get a select (no wrong-family ids possible); base-URL
 *  engines (openai_api) get free text — any model id may be legal there —
 *  with the models the server listed as suggestions (`list`, TASKS S3). */
const ModelPicker: FC<{
  name: string;
  value: string;
  fallback: string;
  options: string[];
  freeText: boolean;
  list?: string;
}> = ({ name, value, fallback, options, freeText, list }) =>
  freeText ? (
    // A model id is typed and suggested here: data, whatever the page's language.
    <Input
      type="text"
      name={name}
      value={value}
      placeholder={fallback || t('settings.modelId')}
      list={list}
      autocomplete="off"
      mono
      translate={fallback ? 'no' : undefined}
    />
  ) : (
    <Select name={name}>
      <option value="" selected={value === ''}>
        {t('settings.modelDefault', { model: fallback })}
      </option>
      {options.map((m) => (
        <option value={m} selected={value === m} translate="no">
          {m}
        </option>
      ))}
    </Select>
  );

/** One line under each relocation choice, as catalog keys — editor copy, not vocabulary. */
const RELOCATION_HINT = {
  no: 'relocation.hint.no',
  yes: 'relocation.hint.yes',
  sponsorship: 'relocation.hint.sponsorship',
} as const satisfies Record<(typeof RELOCATION_CODES)[number], MessageKey>;

const ProfileEditor: FC<{
  profile: Profile;
  availableTargets: AvailableTarget[];
  resumes: ResumeListItem[];
  draft?: ProfileDraftNotice | null;
  sent?: ProfileSentText | null;
  reclassifyQuestion: string;
}> = ({ profile, availableTargets, resumes, draft, sent, reclassifyQuestion }) => {
  // A draft from a resume, or a save that was refused, is read before it is kept: nothing of it stays folded (ADR 0015).
  const reviewing = Boolean(draft) || Boolean(sent);
  const rulesCount = parsePriorityRules(profile.priorityRules).length;
  // Open the advanced block only when free-form content lives in it. The alert
  // destination deliberately doesn't count: one picked target is not something
  // to read on every visit.
  const advancedOpen =
    Boolean(profile.notes && profile.notes.trim().length > 0) ||
    profile.onsiteCities.length > 0 ||
    rulesCount > 0 ||
    Boolean(sent?.priorityRules.trim());
  return (
  <form
    method="post"
    action={`/settings/profiles/${profile.id}/save`}
    class="space-y-5"
    data-dirty-watch
  >
    {/* Warn, not violet: an unsaved draft, the state "Unsaved changes" names in warn too.
        Violet is for the button that spends the AI (DESIGN.md), not for what it wrote. */}
    {draft && (
      <Notice tone="warn" role="status">
        {tRich(
          draft.warnings.length > 0 ? 'settings.draftNoticeWarned' : 'settings.draftNotice',
          { resume: draft.resumeName, changed: draft.changed.join(', '), warnings: draft.warnings.join('; ') },
          { b: (words) => <span class="font-medium">{words}</span> },
        )}
      </Notice>
    )}
    <div class="grid gap-4 sm:grid-cols-2">
      <Field label={t('settings.name')} hint={t('settings.yoursAloneNothingReadsIt')}>
        <Input type="text" name="name" required value={profile.name} />
      </Field>
      <Field
        label={t('settings.resumeForThisSearch')}
        hint={t('settings.preselectedOnTheJobPages')}
      >
        <Select name="resumeId">
          <option value="" selected={profile.resumeId === null}>
            {t('settings.pickBySkillOverlap')}
          </option>
          {resumes.map((r) => (
            <option value={r.id} selected={profile.resumeId === r.id} translate="no">
              {resumeOption(r)}
            </option>
          ))}
        </Select>
      </Field>
    </div>

    <fieldset class="space-y-4">
      <legend class="text-label text-ink">{t('settings.whatAreWeHuntingFor')}</legend>
      <Hint class="!mt-0.5">
        {t('settings.technologiesGoInTheRequired')}
      </Hint>
      <TagListInput
        label={t('settings.roleTypes')}
        hint={t('settings.titleShapesYouAcceptThey')}
        name="roleTypes"
        values={profile.roleTypes}
        placeholder={t('settings.backendFullStack')}
      />
      <div>
        <div class="text-label text-ink">{t('settings.seniority')}</div>
        <div class="mt-1.5 flex flex-wrap gap-1.5">
          {SENIORITY_LEVELS.map((s) => (
            <PillCheckbox name="seniority" value={s} checked={profile.seniority.includes(s)}>
              {t(`settings.seniority.${s}`)}
            </PillCheckbox>
          ))}
        </div>
      </div>
      <TagListInput
        label={t('settings.techStackRequired')}
        hint={t('settings.coreSkillsHint')}
        name="stackRequired"
        values={profile.stackRequired}
        chipLabel={techLabel}
        placeholder={t('settings.phpLaravelMysql')}
      />
      {/* Secondary to the three above: one press away, with how many are set on the closed line (#720). */}
      <Disclosure variant="quiet" summary={t('settings.stackNiceToHave')} count={profile.stackNiceToHave.length} open={reviewing}>
        <div class="mt-2">
          <TagListInput
            label={t('settings.stackNiceToHave')}
            hint={t('settings.raiseTheFitScoreWhen')}
            name="stackNiceToHave"
            values={profile.stackNiceToHave}
            chipLabel={techLabel}
            placeholder={t('settings.dockerAws')}
          />
        </div>
      </Disclosure>
    </fieldset>

    <fieldset class="space-y-3">
      <legend class="text-label text-ink">{t('settings.locationLegend')}</legend>
      <Hint class="!mt-0.5">{t('settings.countriesAndRegionsAddUp')}</Hint>
      <div>
        <div class="text-label text-ink">{t('settings.arrangementsYouAccept')}</div>
        <div class="mt-1.5 flex flex-wrap gap-1.5">
          {PROFILE_WORKPLACES.map((w) => (
            <PillCheckbox name="workplace" value={w} checked={profile.workplace.includes(w)}>
              {workplaceName(w)}
            </PillCheckbox>
          ))}
        </div>
      </div>
      <TagListInput
        label={t('settings.countries')}
        hint={t('settings.typeACountryInAny')}
        more={t('settings.polandPolskaAndPlAll')}
        name="countries"
        // Each line goes back through the form: the flag is what the save reads, so the name may be in any language.
        values={sent?.countries ?? profile.countries.map(countryChip)}
        placeholder={t('settings.polandGermanyNetherlands')}
        rows={2}
        picker="countries"
      />
      {/* Regions tick open by themselves when one is set: a place the search hunts in is never out of sight. */}
      <Disclosure variant="quiet" summary={t('settings.morePlaces')} count={placeExtrasSet(profile)} open={reviewing || profile.regions.length > 0}>
      <div class="mt-3 space-y-3">
      <div>
        <div class="text-label text-ink">{t('settings.regions')}</div>
        <Hint class="mt-0.5">{t('settings.aGroupCountsAsA')}</Hint>
        <div class="mt-1.5 flex flex-wrap gap-1.5">
          {REGIONS.map((r) => (
            <PillCheckbox name="regions" value={r.code} checked={profile.regions.includes(r.code)}>
              {r.flag ? `${r.flag} ${placeName(r.code)}` : placeName(r.code)}
            </PillCheckbox>
          ))}
        </div>
      </div>
      <Field
        label={t('settings.iLiveIn')}
        hint={t('settings.notAPlaceThisSearch')}
      >
        <Select name="residence">
          <option value="" selected={!profile.residence}>
            {t('settings.notSet')}
          </option>
          {COUNTRIES.map((c) => (
            <option value={c.code} selected={profile.residence === c.code}>
              {c.flag} {placeName(c.code)}
            </option>
          ))}
        </Select>
      </Field>
      <div>
        <div class="text-label text-ink">{t('settings.ifTheRoleIsSomewhere')}</div>
        <div class="mt-1.5 grid gap-2 sm:grid-cols-3">
          {RELOCATION_CODES.map((r) => (
            <Radio
              name="relocation"
              value={r}
              checked={(profile.relocation ?? 'no') === r}
              title={t(RELOCATION_LABEL[r])}
            >
              {t(RELOCATION_HINT[r])}
            </Radio>
          ))}
        </div>
      </div>
      </div>
      </Disclosure>
    </fieldset>

    {/* The two numbers that decide what reaches you sit in sight; before 2.54 they hid under Advanced. */}
    <fieldset class="space-y-4">
      <legend class="text-label text-ink">{t('settings.matchingLegend')}</legend>
      <div class="grid gap-4 sm:grid-cols-2">
        <Field label={t('settings.minFitScore0100')} hint={t('settings.jobsBelowItAreStored')}>
          <Input type="number" name="minFitScore" min="0" max="100" value={profile.minFitScore} />
        </Field>
        <Field label={t('settings.minSalaryUsdYear')} hint={t('settings.n0NoSalaryFilter')}>
          <Input
            type="number"
            name="minSalaryUsd"
            min="0"
            max={String(MAX_MIN_SALARY_USD)}
            step="1000"
            value={profile.minSalaryUsd}
          />
        </Field>
      </div>
      <TagListInput
        label={t('settings.stackExcludeAutoRejectIn')}
        hint={t('settings.ifTheTitleContainsAny')}
        name="stackExclude"
        values={profile.stackExclude}
        chipLabel={techLabel}
      />
    </fieldset>

    <details class="rounded-md border border-line" open={advancedOpen}>
      <summary class="cursor-pointer select-none rounded-md px-4 py-3 text-note font-medium text-ink transition-colors duration-150 hover:text-accent-strong">
        {t('settings.advancedSummary')}
        <span class="ml-2 font-normal text-ink-faint">
          {t('settings.advancedSummaryNote')}
        </span>
      </summary>
      <div class="space-y-5 border-t border-line px-4 py-4">
        <Field
          label={t('settings.notesForTheClassifier')}
          hint={t('settings.freeFormContextAiAdjacent')}
        >
          <Textarea name="notes" rows={3}>
            {profile.notes ?? ''}
          </Textarea>
        </Field>

        <TagListInput
          label={t('settings.onSiteCitiesOkTo')}
          hint={t('settings.onePerLineAustinTx')}
          name="onsiteCities"
          values={profile.onsiteCities}
          rows={2}
          split="lines"
        />

        <PriorityRulesEditor profile={profile} typed={sent?.priorityRules} />

        <Field label={t('settings.alertTarget')} class="sm:max-w-md">
          <Select name="notificationTargetId">
            <option value="" selected={profile.notificationTargetId === null}>
              {t('settings.broadcastToAllActive')}
            </option>
            {availableTargets.map((target) => (
              <option value={target.id} selected={profile.notificationTargetId === target.id}>
                {t('settings.targetOption', { name: target.name, kind: KIND_LABEL[target.kind], active: target.active ? 'yes' : 'no' })}
              </option>
            ))}
          </Select>
        </Field>
      </div>
    </details>

    {/* Sticks to the bottom of the window while the editor scrolls: a long form keeps its Save in reach. */}
    <div class="sticky bottom-0 z-10 -mx-5 flex flex-wrap items-center gap-3 border-t border-line bg-surface-raised px-5 py-3">
      <Button size="lg">{t('settings.saveProfile')}</Button>
      <ConfirmAction
        action={`/settings/profiles/${profile.id}/save`}
        submit={{ name: 'action', value: 'save-and-reclassify' }}
        label={t('settings.saveReClassify')}
        confirm={reclassifyQuestion}
        variant="violet"
        size="lg"
      />
      <span data-dirty-indicator hidden={!draft && !sent} class="text-note font-medium text-warn">
        {t('settings.unsavedChanges')}
      </span>
    </div>
  </form>
  );
};

/** `typed`: the text a refused save sent, a line the save could not read included (#549). */
const PriorityRulesEditor: FC<{ profile: Profile; typed?: string }> = ({ profile, typed }) => {
  const rules = parsePriorityRules(profile.priorityRules);
  const text = typed ?? formatPriorityRulesText(rules);
  // One row per rule and an empty one to add the next (#560): no rule language to write.
  const rows: RuleRow[] = [...ruleRows(text), { label: '', techs: '', regions: '', floor: '' }];
  return (
    <details class="rounded-md border border-line" open={text.trim().length > 0}>
      <summary class="cursor-pointer select-none rounded-md px-4 py-3 text-note font-medium text-ink transition-colors duration-150 hover:text-accent-strong">
        {t('settings.priorityRulesSummary')}
        <span class="ml-2 font-normal text-ink-faint">
          {rules.length > 0 ? t('settings.rulesSet', { n: rules.length }) : t('settings.noneSet')}
        </span>
      </summary>
      <div class="border-t border-line px-4 py-4">
        <Hint>{t('settings.rules.intro')}</Hint>
        <Hint class="mt-1">
          {tRich('settings.priorityRulesRegions', {}, {
            phrase: () => <Code>Remote US</Code>,
            bare: () => <Code>Remote</Code>,
            list: () => <Code>Remote US, United States, USA, Worldwide</Code>,
          })}
        </Hint>
        <div class="mt-3 space-y-3">
          {rows.map((row, i) => {
            const fresh = i === rows.length - 1;
            return (
              <fieldset class="rounded-md border border-line p-3">
                <legend class="px-1 text-meta text-ink-faint">
                  {fresh ? t('settings.rules.new') : t('settings.rules.rule', { n: i + 1 })}
                </legend>
                <div class="grid gap-3 sm:grid-cols-2 lg:grid-cols-[minmax(0,2fr)_minmax(0,2fr)_7rem_minmax(0,1.5fr)]">
                  <Field label={t('settings.rules.techs')}>
                    <Input name="ruleTechs" value={row.techs} placeholder="php, laravel" translate="no" />
                  </Field>
                  <Field label={t('settings.rules.regions')}>
                    <Input name="ruleRegions" value={row.regions} placeholder="Remote US, United States" translate="no" />
                  </Field>
                  <Field label={t('settings.rules.floor')}>
                    <Input name="ruleFloor" value={row.floor} placeholder="90" inputmode="numeric" translate="no" />
                  </Field>
                  <Field label={t('settings.rules.label')}>
                    <Input name="ruleLabel" value={row.label} maxlength={80} translate="no" />
                  </Field>
                </div>
                {!fresh && (
                  <div class="mt-2">
                    <Checkbox name="ruleRemove" value={String(i)}>
                      {t('settings.rules.remove')}
                    </Checkbox>
                  </div>
                )}
              </fieldset>
            );
          })}
        </div>
        <Hint class="mt-2">{t('settings.rules.addHint')}</Hint>
        {rules.length > 0 && (
          <div class="mt-2 flex flex-wrap gap-1.5" translate="no">
            {rules.map((r) => (
              <Tag>
                {r.label} → ≥{r.minFitFloor}
              </Tag>
            ))}
          </div>
        )}
      </div>
    </details>
  );
};

/**
 * Progressive enhancement only: chip editors write back into their hidden
 * textarea (newline-joined), so the POST body the routes parse is unchanged.
 */
const MODELS_BOOT = `
import { init } from '/static/settings-models.mjs';
init();
import { mountChipEditors } from '/static/chips.mjs';
mountChipEditors();
import { mountCountryPickers } from '/static/countries.mjs';
mountCountryPickers();
`;

const SETTINGS_JS = `
  (function () {

    // The daily summary's empty time pickers fold behind "Add another time", one shown per press.
    document.querySelectorAll('[data-digest-times]').forEach(function (set) {
      var add = set.querySelector('[data-add-time]');
      var empty = Array.prototype.slice.call(set.querySelectorAll('[data-digest-slot="empty"]'));
      if (!add || empty.length === 0) return;
      empty.forEach(function (slot) { slot.hidden = true; });
      add.hidden = false;
      add.addEventListener('click', function () {
        var next = empty.shift();
        if (next) { next.hidden = false; var pick = next.querySelector('select'); if (pick) pick.focus(); }
        if (empty.length === 0) add.hidden = true;
      });
    });

    document.querySelectorAll('[data-dirty-watch]').forEach(function (form) {
      var indicator = form.querySelector('[data-dirty-indicator]');
      if (!indicator) return;
      function markDirty() { indicator.hidden = false; }
      form.addEventListener('input', markDirty);
      form.addEventListener('change', markDirty);
    });
  })();
`;
