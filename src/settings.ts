import { AtsType } from '@prisma/client';
import type { Prisma, NotificationTarget } from '@prisma/client';
import { isUniqueViolation, prisma } from './db';
import { logger } from './logger';
import type { AiEngineConfig } from './ai-engine';
import { parseAiKeys, type AiKeyProviderId, type AiKeys } from './ai-keys';
import { parseSourceKeys, type KeyedSource, type SourceKeyField, type SourceKeys } from './source-keys';
import { parsePackSettings, type PackSettings } from './pack/settings';
import { parseSchedule, type Schedule } from './user-schedule';
import { config } from './config';
import { APP_VERSION } from './app-version';
import { isLocale, languageKeptAtSetup, type Locale } from './i18n/locale';
import { t } from './i18n/t';
import { telegramFailure, telegramReason, type TelegramFailure } from './notify/telegram-check';
import { readVoiceSettings, type VoiceSettings } from './practice/voice-plan';

export const SETTINGS_ID = 1;
const TELEGRAM_API = 'https://api.telegram.org';
const TELEGRAM_TIMEOUT_MS = 10_000;

export type ClassifierMode = 'single' | 'two_stage';

export interface AppSettingsView {
  telegramEnabled: boolean;
  classifierMode: ClassifierMode;
  applicationTrackingEnabled: boolean;
  staleApplicationsDigestEnabled: boolean;
  hnParserEnabled: boolean;
  disabledSources: string[];
  discoveryEnabled: boolean;
  fetchingEnabled: boolean;
  /** One digest line when a source crosses the failure streak (ADR 0019). */
  sourceHealthAlerts: boolean;
  /** Raw AppSettings.aiEngine JSON — parse with parseAiEngineConfig. */
  aiEngine: unknown;
  /** ADR 0055: the monthly ceiling on billed AI money, in cents; null = none. */
  aiBudgetCents: number | null;
  /** TASKS N9: look for a newer release once a week; off by default. */
  updateCheck: boolean;
  /** The last release the check saw, and when; null until it has looked. */
  latestVersion: string | null;
  latestCheckedAt: Date | null;
  /** ADR 0069: check links against a downloaded list of known phishing hosts; off by default. */
  linkList: boolean;
  /** TASKS S1: the OpenAI-compatible engine's server; null = OPENAI_BASE_URL from .env. */
  openAiBaseUrl: string | null;
  /** ADR 0057: the local engine's Ollama root (null = OLLAMA_URL) and its context window (null = the default). */
  localAiUrl: string | null;
  localContextTokens: number | null;
  /** ADR 0056: turn postings away at a company applied to in the last N days; null = off. */
  reapplyDays: number | null;
  /** When init.ts gave the older rows their employer keys; null = not yet. */
  employersFilledAt: Date | null;
  /** Raw AppSettings.pack JSON — parse with parsePackSettings (ADR 0063). */
  pack: unknown;
  /** #487: the address the dashboard is opened at, for links in messages; null = none. */
  dashboardUrl: string | null;
  /** Raw AppSettings.coverAngles JSON — parse with readCoverAngles. */
  coverAngles: unknown;
  /** Raw AppSettings.pipelineStages JSON — parse with parseStageConfig (ADR 0025). */
  pipelineStages: unknown;
  /** Raw AppSettings.schedule JSON — parse with parseSchedule (TASKS §16). */
  schedule: unknown;
  /** NULL until the first-run wizard finishes or is skipped — `/` redirects to /welcome meanwhile. */
  setupCompletedAt: Date | null;
  /** TASKS §19 (ADR 0049): the Screening section exists only while this is on. */
  employerMode: boolean;
  /** How long a screening and its applicant files are kept (ADR 0048). */
  screeningRetentionDays: number;
  /** ADR 0061: the interface's language; null = never chosen (English, the browser's offered once). */
  locale: Locale | null;
  updatedAt: Date;
}

/**
 * Creates the singleton AppSettings row if it is missing. Callers that reach
 * for it with raw SQL — an atomic `jsonb_set`, a `FOR UPDATE` lock — need the
 * row to exist first: an UPDATE or a lock over nothing is a silent no-op.
 */
async function ensureSettingsRow(): Promise<void> {
  await prisma.appSettings.upsert({
    where: { id: SETTINGS_ID },
    update: {},
    create: { id: SETTINGS_ID },
  });
}

/**
 * Run a write that has to be the only one of its kind in flight (issue #70).
 *
 * Some invariants are about a SET of rows, not one of them: at most eight
 * searches running, exactly one default resume, exactly one scratch resume,
 * the primary search not deleted from under the tab that is switching it.
 * Counting and then writing is check-then-act — two tabs both read the old
 * count and both pass — and a transaction alone does not fix it, because at
 * Read Committed each one counts inside its own snapshot. Locking the rows
 * that were counted cannot help either: it cannot see a row that appeared
 * while we waited.
 *
 * So every such writer queues on the one row that stands for global state,
 * and the loser reads again after the winner has committed.
 */
export async function withGlobalWriteLock<T>(
  run: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T> {
  await ensureSettingsRow();
  return prisma.$transaction(
    async (tx) => {
      await tx.$queryRaw`SELECT id FROM app_settings WHERE id = ${SETTINGS_ID} FOR UPDATE`;
      return run(tx);
    },
    // The wait for the lock is spent INSIDE the transaction, so it counts
    // against this budget. Prisma's default of 5 s was set when one caller
    // held the row for a few queries; a resume upload writes its bytes under
    // it now, and a waiter should queue rather than fail.
    { timeout: LOCK_TIMEOUT_MS },
  );
}

const LOCK_TIMEOUT_MS = 20_000;

/**
 * Returns the singleton AppSettings row, creating it with defaults if missing.
 */
export async function getSettings(): Promise<AppSettingsView> {
  const row = await prisma.appSettings.upsert({
    where: { id: SETTINGS_ID },
    update: {},
    create: { id: SETTINGS_ID },
  });
  return {
    telegramEnabled: row.telegramEnabled,
    classifierMode: normaliseClassifierMode(row.classifierMode),
    applicationTrackingEnabled: row.applicationTrackingEnabled,
    staleApplicationsDigestEnabled: row.staleApplicationsDigestEnabled,
    hnParserEnabled: row.hnParserEnabled,
    disabledSources: row.disabledSources,
    discoveryEnabled: row.discoveryEnabled,
    fetchingEnabled: row.fetchingEnabled,
    sourceHealthAlerts: row.sourceHealthAlerts,
    aiEngine: row.aiEngine,
    aiBudgetCents: row.aiBudgetCents,
    updateCheck: row.updateCheck,
    latestVersion: row.latestVersion,
    latestCheckedAt: row.latestCheckedAt,
    linkList: row.linkList,
    openAiBaseUrl: row.openAiBaseUrl,
    localAiUrl: row.localAiUrl,
    localContextTokens: row.localContextTokens,
    reapplyDays: row.reapplyDays,
    employersFilledAt: row.employersFilledAt,
    pack: row.pack,
    dashboardUrl: row.dashboardUrl,
    coverAngles: row.coverAngles,
    pipelineStages: row.pipelineStages,
    schedule: row.schedule,
    setupCompletedAt: row.setupCompletedAt,
    employerMode: row.employerMode,
    screeningRetentionDays: row.screeningRetentionDays,
    locale: storedLocale(row.locale),
    updatedAt: row.updatedAt,
  };
}

/** A code this build knows, or null: a language a later release added reads as "never chosen" after a rollback. */
function storedLocale(value: string | null): Locale | null {
  return isLocale(value) ? value : null;
}

/**
 * This install's identity (docs/scale-plan.md §2). Read at worker boot to
 * pick the cron minute; deliberately outside AppSettingsView, because
 * nothing renders it and nothing else has any business with it.
 */
export async function getInstanceId(): Promise<string> {
  const row = await prisma.appSettings.upsert({
    where: { id: SETTINGS_ID },
    update: {},
    create: { id: SETTINGS_ID },
    select: { instanceId: true },
  });
  return row.instanceId;
}

/**
 * Marks the first-run wizard as finished (or skipped); `/` stops redirecting.
 * `shownIn` is the language the wizard was read in: with none chosen yet it
 * becomes the choice, so the interface does not turn English the moment setup
 * ends (ADR 0061) — unless it was English, which chose nothing
 * (`locale.ts:languageKeptAtSetup`, #355). A language already chosen is left alone.
 */
export async function setSetupCompleted(shownIn: Locale): Promise<void> {
  await prisma.appSettings.upsert({
    where: { id: SETTINGS_ID },
    update: { setupCompletedAt: new Date() },
    create: { id: SETTINGS_ID, setupCompletedAt: new Date() },
  });
  // A new install has read nothing yet and has nothing to be told: "What's new" starts with the next update.
  await prisma.appSettings.updateMany({ where: { id: SETTINGS_ID, seenVersion: null }, data: { seenVersion: APP_VERSION } });
  const kept = languageKeptAtSetup(shownIn);
  if (kept) await prisma.appSettings.updateMany({ where: { id: SETTINGS_ID, locale: null }, data: { locale: kept } });
  logger.info('settings: setup marked complete');
}

/**
 * What every page is written in: the zone of its dates, the stored language
 * and whether setup is done (web/language.ts turns the last two into the
 * language of the request). One read per request.
 */
export async function getDisplaySettings(): Promise<{ timezone: string; locale: Locale | null; setupCompleted: boolean; seenVersion: string | null }> {
  const row = await prisma.appSettings.findUnique({
    where: { id: SETTINGS_ID },
    select: { schedule: true, locale: true, setupCompletedAt: true, seenVersion: true },
  });
  return {
    timezone: parseSchedule(row?.schedule ?? null, config.TZ).timezone,
    locale: storedLocale(row?.locale ?? null),
    // No row yet is a first run: init.ts has not seeded, and the wizard is what comes next.
    setupCompleted: row ? row.setupCompletedAt !== null : false,
    seenVersion: row?.seenVersion ?? null,
  };
}

/** The person opened "What's new" on this release (web/routes/whats-new.tsx — the one writer after setup). */
export async function setSeenVersion(version: string): Promise<void> {
  await prisma.appSettings.updateMany({ where: { id: SETTINGS_ID }, data: { seenVersion: version } });
}

/** ADR 0061: the interface's language, chosen in the menu or on Settings → General. */
export async function setLocale(locale: Locale): Promise<void> {
  await prisma.appSettings.upsert({
    where: { id: SETTINGS_ID },
    update: { locale },
    create: { id: SETTINGS_ID, locale },
  });
  logger.info({ locale }, 'settings: language set');
}

/**
 * Standing cover-letter angle inputs (F8.1) — written on every generation,
 * prefilled into the card on every job page, so the user types them once.
 */
export async function setCoverAngles(angles: {
  whyCompany?: string;
  problem?: string;
  approach?: string;
  notes?: string;
}): Promise<void> {
  const value = JSON.parse(JSON.stringify(angles)) as Prisma.InputJsonValue;
  await prisma.appSettings.upsert({
    where: { id: SETTINGS_ID },
    update: { coverAngles: value },
    create: { id: SETTINGS_ID, coverAngles: value },
  });
}

/** The board's work columns (ADR 0025) — always a full, validated list. */
export async function setPipelineStages(
  stages: { key: string; label: string }[],
): Promise<void> {
  const value = JSON.parse(JSON.stringify(stages)) as Prisma.InputJsonValue;
  await prisma.appSettings.upsert({
    where: { id: SETTINGS_ID },
    update: { pipelineStages: value },
    create: { id: SETTINGS_ID, pipelineStages: value },
  });
}

export async function setAiEngineConfig(engine: AiEngineConfig): Promise<void> {
  const value = engine as unknown as Prisma.InputJsonValue;
  await prisma.appSettings.upsert({
    where: { id: SETTINGS_ID },
    update: { aiEngine: value },
    create: { id: SETTINGS_ID, aiEngine: value },
  });
  logger.info({ engine }, 'settings: ai engine updated');
}

/**
 * The pasted per-engine credentials (ADR 0027). Deliberately NOT part of
 * AppSettingsView: a secret is only ever read by the code that is about to
 * use it, so an ordinary settings read can never carry one into a log line
 * or a rendered page.
 */
export async function getAiKeys(): Promise<AiKeys> {
  const row = await prisma.appSettings.findUnique({
    where: { id: SETTINGS_ID },
    select: { aiKeys: true },
  });
  return parseAiKeys(row?.aiKeys ?? null);
}

/**
 * Stores a pasted key, or removes it when `key` is blank. Logs the engine only.
 *
 * The merge is one SQL statement on purpose (issue #72). Read the map, merge
 * in memory, write the map back and two tabs saving two engines lose one of
 * them: the later write carries a snapshot taken before the earlier one. A
 * transaction around the same read and write would not help — Postgres runs
 * at Read Committed, so the read inside it still returns the version current
 * when it started. `jsonb_set` (and `-` for a removal) touches one path and
 * leaves every other engine's key exactly as the row has it, so the database
 * does the merge and there is no window to lose.
 */
export async function setAiKey(id: AiKeyProviderId, key: string): Promise<void> {
  const value = key.trim();
  // The statement below is an UPDATE, so the singleton row has to exist.
  await ensureSettingsRow();
  if (value.length === 0) {
    await prisma.$executeRaw`
      UPDATE app_settings SET "aiKeys" = COALESCE("aiKeys", '{}'::jsonb) - ${id}
      WHERE id = ${SETTINGS_ID}`;
  } else {
    await prisma.$executeRaw`
      UPDATE app_settings SET "aiKeys" =
        jsonb_set(COALESCE("aiKeys", '{}'::jsonb), ARRAY[${id}], to_jsonb(${value}::text), true)
      WHERE id = ${SETTINGS_ID}`;
  }
  logger.info({ provider: id, stored: value.length > 0 }, 'settings: ai key updated');
}

/** The keyed sources' credentials (ADR 0034) — same rules as getAiKeys: read only by the code about to use them. */
export async function getSourceKeys(): Promise<SourceKeys> {
  const row = await prisma.appSettings.findUnique({
    where: { id: SETTINGS_ID },
    select: { sourceKeys: true },
  });
  return parseSourceKeys(row?.sourceKeys ?? null);
}

/** Stores one field of one source's credential, or removes it when blank. One SQL merge, as setAiKey. */
export async function setSourceKey(source: KeyedSource, field: SourceKeyField, value: string): Promise<void> {
  const secret = value.trim();
  await ensureSettingsRow();
  if (secret.length === 0) {
    await prisma.$executeRaw`
      UPDATE app_settings SET "sourceKeys" =
        jsonb_set(COALESCE("sourceKeys", '{}'::jsonb), ARRAY[${source}],
          COALESCE("sourceKeys" -> ${source}, '{}'::jsonb) - ${field}, true)
      WHERE id = ${SETTINGS_ID}`;
  } else {
    // jsonb_set never creates the parent object, so the source's map is
    // put in place first — measured: a two-element path over '{}' is a
    // silent no-op, and the flash said "saved" over a row that had nothing.
    await prisma.$executeRaw`
      UPDATE app_settings SET "sourceKeys" =
        jsonb_set(
          jsonb_set(COALESCE("sourceKeys", '{}'::jsonb), ARRAY[${source}], COALESCE("sourceKeys" -> ${source}, '{}'::jsonb), true),
          ARRAY[${source}, ${field}], to_jsonb(${secret}::text), true)
      WHERE id = ${SETTINGS_ID}`;
  }
  logger.info({ source, field, stored: secret.length > 0 }, 'settings: source key updated');
}

/**
 * The schedule as the gate wants it: parsed, with `config.TZ` standing in for
 * a zone the user never chose. One read per heartbeat, so a change on
 * /settings takes effect on the next one (gotcha 9).
 */
export async function getSchedule(): Promise<Schedule> {
  const row = await prisma.appSettings.findUnique({ where: { id: SETTINGS_ID }, select: { schedule: true } });
  return parseSchedule(row?.schedule ?? null, config.TZ);
}

/** Stores the whole object — a schedule is only ever edited as one form. */
export async function setSchedule(schedule: Schedule): Promise<void> {
  await prisma.appSettings.upsert({
    where: { id: SETTINGS_ID },
    update: { schedule },
    create: { id: SETTINGS_ID, schedule },
  });
  logger.info({ schedule }, 'settings: schedule updated');
}

export async function setTelegramEnabled(enabled: boolean): Promise<void> {
  await prisma.appSettings.upsert({
    where: { id: SETTINGS_ID },
    update: { telegramEnabled: enabled },
    create: { id: SETTINGS_ID, telegramEnabled: enabled },
  });
}

/**
 * The monthly AI budget (ADR 0055). A new ceiling forgets the warnings this
 * month already sent: they were about the old one.
 */
export async function setAiBudgetCents(cents: number | null): Promise<void> {
  await prisma.appSettings.upsert({
    where: { id: SETTINGS_ID },
    update: { aiBudgetCents: cents, aiBudgetAlerted: null },
    create: { id: SETTINGS_ID, aiBudgetCents: cents },
  });
  logger.info({ cents }, 'settings: AI budget set');
}

export async function setUpdateCheck(enabled: boolean): Promise<void> {
  await prisma.appSettings.upsert({
    where: { id: SETTINGS_ID },
    update: { updateCheck: enabled },
    create: { id: SETTINGS_ID, updateCheck: enabled },
  });
}

export async function setLinkList(enabled: boolean): Promise<void> {
  await prisma.appSettings.upsert({
    where: { id: SETTINGS_ID },
    update: { linkList: enabled },
    create: { id: SETTINGS_ID, linkList: enabled },
  });
}

/** ADR 0073: how a practice round's interviewer sounds. */
export async function getVoiceSettings(): Promise<VoiceSettings> {
  const row = await prisma.appSettings.findUnique({ where: { id: SETTINGS_ID }, select: { practice: true } });
  return readVoiceSettings(row?.practice);
}

let voiceWrites: Promise<void> = Promise.resolve();

/** One write at a time: a download that ends while the speed is changed loses neither. */
export function updateVoiceSettings(change: Partial<VoiceSettings>): Promise<void> {
  const write = voiceWrites.then(async () => {
    const practice = { ...(await getVoiceSettings()), ...change };
    await prisma.appSettings.upsert({ where: { id: SETTINGS_ID }, update: { practice }, create: { id: SETTINGS_ID, practice } });
  });
  voiceWrites = write.catch(() => undefined);
  return write;
}

/** TASKS S1: the OpenAI-compatible engine's server, or null for the .env one. The route checks the address. */
export async function setOpenAiBaseUrl(url: string | null): Promise<void> {
  await prisma.appSettings.upsert({
    where: { id: SETTINGS_ID },
    update: { openAiBaseUrl: url },
    create: { id: SETTINGS_ID, openAiBaseUrl: url },
  });
  logger.info({ cleared: url === null }, 'settings: openai base url updated');
}

/** ADR 0057: the local engine's Ollama root, or null for OLLAMA_URL. The route checks the address. */
export async function setLocalAiUrl(url: string | null): Promise<void> {
  await prisma.appSettings.upsert({
    where: { id: SETTINGS_ID },
    update: { localAiUrl: url },
    create: { id: SETTINGS_ID, localAiUrl: url },
  });
  logger.info({ cleared: url === null }, 'settings: local ai url updated');
}

/** ADR 0057: the local engine's context window in tokens, or null for the default. The route checks the choice. */
export async function setLocalContextTokens(tokens: number | null): Promise<void> {
  await prisma.appSettings.upsert({
    where: { id: SETTINGS_ID },
    update: { localContextTokens: tokens },
    create: { id: SETTINGS_ID, localContextTokens: tokens },
  });
}

/** #487: the dashboard's address for links in messages, or null for none. The route checks the address. */
export async function setDashboardUrl(url: string | null): Promise<void> {
  await prisma.appSettings.upsert({
    where: { id: SETTINGS_ID },
    update: { dashboardUrl: url },
    create: { id: SETTINGS_ID, dashboardUrl: url },
  });
  logger.info({ cleared: url === null }, 'settings: dashboard address updated');
}

/** ADR 0056: the re-apply window in days, or null to switch it off. The route checks the choice. */
export async function setReapplyDays(days: number | null): Promise<void> {
  await prisma.appSettings.upsert({
    where: { id: SETTINGS_ID },
    update: { reapplyDays: days },
    create: { id: SETTINGS_ID, reapplyDays: days },
  });
  logger.info({ days }, 'settings: re-apply window set');
}

/** ADR 0063: what the person decided about application packs; off until they say otherwise. */
export async function getPackSettings(): Promise<PackSettings> {
  const row = await prisma.appSettings.findUnique({ where: { id: SETTINGS_ID }, select: { pack: true } });
  return parsePackSettings(row?.pack);
}

export async function setPackSettings(pack: PackSettings): Promise<void> {
  const value = pack as unknown as Prisma.InputJsonValue;
  await prisma.appSettings.upsert({
    where: { id: SETTINGS_ID },
    update: { pack: value },
    create: { id: SETTINGS_ID, pack: value },
  });
  logger.info({ enabled: pack.enabled, minFit: pack.minFit, dailyLimit: pack.dailyLimit }, 'settings: application packs set');
}

/** init.ts filled the older rows' employer keys; it never runs again. */
export async function markEmployersFilled(at: Date): Promise<void> {
  await prisma.appSettings.update({ where: { id: SETTINGS_ID }, data: { employersFilledAt: at } });
}

/** What the update check saw: the latest release (null = none it could read) and when it looked. */
export async function setLatestRelease(version: string | null, at: Date): Promise<void> {
  await prisma.appSettings.update({ where: { id: SETTINGS_ID }, data: { latestVersion: version, latestCheckedAt: at } });
}

export async function setClassifierMode(mode: ClassifierMode): Promise<void> {
  await prisma.appSettings.upsert({
    where: { id: SETTINGS_ID },
    update: { classifierMode: mode },
    create: { id: SETTINGS_ID, classifierMode: mode },
  });
  logger.info({ mode }, 'settings: classifier mode set');
}

export async function setApplicationTrackingEnabled(enabled: boolean): Promise<void> {
  await prisma.appSettings.upsert({
    where: { id: SETTINGS_ID },
    update: { applicationTrackingEnabled: enabled },
    create: { id: SETTINGS_ID, applicationTrackingEnabled: enabled },
  });
}

export async function setStaleApplicationsDigestEnabled(
  enabled: boolean,
): Promise<void> {
  await prisma.appSettings.upsert({
    where: { id: SETTINGS_ID },
    update: { staleApplicationsDigestEnabled: enabled },
    create: { id: SETTINGS_ID, staleApplicationsDigestEnabled: enabled },
  });
}

export async function setHnParserEnabled(enabled: boolean): Promise<void> {
  await prisma.appSettings.upsert({
    where: { id: SETTINGS_ID },
    update: { hnParserEnabled: enabled },
    create: { id: SETTINGS_ID, hnParserEnabled: enabled },
  });
}

export async function setDisabledSources(sources: string[]): Promise<void> {
  await prisma.appSettings.upsert({
    where: { id: SETTINGS_ID },
    update: { disabledSources: sources },
    create: { id: SETTINGS_ID, disabledSources: sources },
  });
  logger.info({ disabled: sources }, 'settings: disabled sources updated');
}

export async function setDiscoveryEnabled(enabled: boolean): Promise<void> {
  await prisma.appSettings.upsert({
    where: { id: SETTINGS_ID },
    update: { discoveryEnabled: enabled },
    create: { id: SETTINGS_ID, discoveryEnabled: enabled },
  });
}

export async function setFetchingEnabled(enabled: boolean): Promise<void> {
  await prisma.appSettings.upsert({
    where: { id: SETTINGS_ID },
    update: { fetchingEnabled: enabled },
    create: { id: SETTINGS_ID, fetchingEnabled: enabled },
  });
  logger.info({ enabled }, enabled ? 'settings: job fetching resumed' : 'settings: job fetching paused');
}

/**
 * `disabledSources` is a free-form String[] column. Anything that is not a
 * live AtsType has to be dropped before it reaches a Prisma enum filter —
 * one stale value there throws and takes the whole job down with it.
 */
export function toAtsTypes(values: string[]): AtsType[] {
  const known = Object.values(AtsType) as string[];
  return values.filter((v): v is AtsType => known.includes(v));
}

/**
 * The source families this install does not poll: the ones switched off on
 * Settings → Sources, and HN "Who is hiring" while its parser is off on
 * /discovery. Either switch means "do not read the thread", so the hourly
 * walk, the monthly pull and the quiet-source lists all read this one list.
 */
export function pausedFamilies(settings: Pick<AppSettingsView, 'disabledSources' | 'hnParserEnabled'>): AtsType[] {
  const off = toAtsTypes(settings.disabledSources);
  if (!settings.hnParserEnabled && !off.includes(AtsType.HN_HIRING)) off.push(AtsType.HN_HIRING);
  return off;
}

export async function setSourceHealthAlerts(enabled: boolean): Promise<void> {
  await prisma.appSettings.upsert({
    where: { id: SETTINGS_ID },
    update: { sourceHealthAlerts: enabled },
    create: { id: SETTINGS_ID, sourceHealthAlerts: enabled },
  });
}

export async function setEmployerMode(enabled: boolean): Promise<void> {
  await prisma.appSettings.upsert({
    where: { id: SETTINGS_ID },
    update: { employerMode: enabled },
    create: { id: SETTINGS_ID, employerMode: enabled },
  });
  logger.info({ enabled }, 'settings: employer mode');
}

export const SCREENING_RETENTION_DAYS = { min: 7, max: 365, default: 90 } as const;

export async function setScreeningRetentionDays(days: number): Promise<void> {
  const value = Math.max(SCREENING_RETENTION_DAYS.min, Math.min(SCREENING_RETENTION_DAYS.max, Math.round(days)));
  await prisma.appSettings.upsert({
    where: { id: SETTINGS_ID },
    update: { screeningRetentionDays: value },
    create: { id: SETTINGS_ID, screeningRetentionDays: value },
  });
}

function normaliseClassifierMode(raw: string): ClassifierMode {
  return raw === 'two_stage' ? 'two_stage' : 'single';
}

export async function listNotificationTargets(): Promise<NotificationTarget[]> {
  return prisma.notificationTarget.findMany({ orderBy: { id: 'asc' } });
}

export async function listActiveNotificationTargets(): Promise<NotificationTarget[]> {
  return prisma.notificationTarget.findMany({
    where: { active: true },
    orderBy: { id: 'asc' },
  });
}

/** A target as the settings form or `.env` hands it over — one shape per channel (ADR 0041). */
export type NewTarget =
  | { kind: 'TELEGRAM'; name: string; botToken: string; chatId: string }
  | { kind: 'DISCORD'; name: string; webhookUrl: string };

/**
 * Null means the destination was already there. `findSameDestination` answers
 * that for a user who is not racing themselves; this answers the tab that
 * pressed Add a moment later, which used to be a bare 500. All four
 * callers check it; a new one that forgets adds a target the user is never
 * told about, which is why it is worth checking.
 */
export async function addNotificationTarget(input: NewTarget): Promise<NotificationTarget | null> {
  try {
    return await prisma.notificationTarget.create({
      data:
        input.kind === 'DISCORD'
          ? { kind: 'DISCORD', name: input.name, webhookUrl: input.webhookUrl, active: true }
          : { kind: 'TELEGRAM', name: input.name, botToken: input.botToken, chatId: input.chatId, active: true },
    });
  } catch (err) {
    if (isUniqueViolation(err)) return null;
    throw err;
  }
}

/** The row that already names this destination — the same bot and chat, or the same webhook — if any (ADR 0053). */
export async function findSameDestination(input: NewTarget): Promise<NotificationTarget | null> {
  return prisma.notificationTarget.findFirst({
    where:
      input.kind === 'DISCORD'
        ? { kind: 'DISCORD', webhookUrl: input.webhookUrl }
        : { kind: 'TELEGRAM', botToken: input.botToken, chatId: input.chatId },
  });
}

/** Sets a destination on or off (#635: never a flip of what is stored); a row already gone is left gone. */
/** False when no destination has that id. */
export async function setNotificationTargetActive(id: number, active: boolean): Promise<boolean> {
  return (await prisma.notificationTarget.updateMany({ where: { id }, data: { active } })).count > 0;
}

export async function deleteNotificationTarget(id: number): Promise<void> {
  await prisma.notificationTarget.delete({ where: { id } }).catch((err) => {
    logger.warn({ err, id }, 'settings: delete target failed (already gone?)');
  });
}

export async function markTargetUsed(id: number): Promise<void> {
  await prisma.notificationTarget
    .update({ where: { id }, data: { lastUsed: new Date() } })
    .catch(() => undefined);
}

export interface TelegramTestResult {
  ok: boolean;
  botUsername?: string;
  error?: string;
  /** On a failure, what Telegram refused: the form words each one apart (#561). */
  failed?: TelegramFailure;
}

/**
 * Verifies a (token, chat) pair by calling getMe + sendMessage.
 * Returns success only if both calls return 200 + ok:true.
 */
export async function testTelegramTarget(
  botToken: string,
  chatId: string,
): Promise<TelegramTestResult> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TELEGRAM_TIMEOUT_MS);
  try {
    const meResp = await fetch(`${TELEGRAM_API}/bot${botToken}/getMe`, {
      signal: ctrl.signal,
    });
    if (!meResp.ok) {
      const body = await meResp.text().catch(() => '');
      return { ok: false, failed: telegramFailure('getMe', meResp.status), error: telegramReason(meResp.status, body) };
    }
    const meData = (await meResp.json()) as {
      ok: boolean;
      result?: { username?: string };
    };
    if (!meData.ok) {
      return { ok: false, failed: 'telegram', error: 'getMe responded with ok=false' };
    }
    const botUsername = meData.result?.username;

    const sendResp = await fetch(`${TELEGRAM_API}/bot${botToken}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: chatId,
        // Plain text, no parse mode: the catalog's words need no escaping here.
        text: t('notify.targetTest'),
        disable_web_page_preview: true,
      }),
      signal: ctrl.signal,
    });
    if (!sendResp.ok) {
      const body = await sendResp.text().catch(() => '');
      return {
        ok: false,
        botUsername,
        failed: telegramFailure('sendMessage', sendResp.status),
        error: telegramReason(sendResp.status, body),
      };
    }
    return { ok: true, botUsername };
  } catch (err) {
    return {
      ok: false,
      failed: 'telegram',
      error: err instanceof Error ? err.message : 'unknown error',
    };
  } finally {
    clearTimeout(timer);
  }
}

export { maskToken } from './text-utils';
