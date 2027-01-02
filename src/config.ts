import './env-load';
import { readFileSync } from 'node:fs';
import os from 'node:os';
import { z } from 'zod';
import { AI_PROVIDER_IDS } from './ai-engine';
import { dataDirFor, localPaths } from './local/data-dir';
import { resolveDatabaseUrl } from './local/db-state';
import { underLauncher } from './local/child';

export const ConfigSchema = z.object({
  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required: start with `npm start`, which runs a database of its own, or set DATABASE_URL in .env'),
  // Default AI backend; /settings → "AI engine" can override it at runtime.
  AI_PROVIDER: z.enum(AI_PROVIDER_IDS).default('anthropic_api'),
  // Optional on purpose, even when AI_PROVIDER selects it. The engine chain
  // resolves at runtime from the database with .env as fallback (ADR 0013/0014):
  // /settings → "AI engine" reports `set ANTHROPIC_API_KEY in .env` and the
  // provider factory throws the same message if this engine is ever used.
  // Failing the process here took down the dashboard — the one place the
  // credential can be set — so `cp .env.example .env` could not reach the UI.
  ANTHROPIC_API_KEY: z.string().optional(),
  CLAUDE_MODEL: z.string().default('claude-haiku-4-5-20251001'),
  // Resume scan + resume-vs-job comparison: a few calls a day where judgment
  // matters more than cost, so a stronger model than the classifier's.
  /** Empty = the backend's own default for the role (ai-engine.ts:defaultModelFor). */
  CLAUDE_MODEL_RESUME: z.string().default(''),
  CLAUDE_MODEL_COVER: z.string().default(''),
  // Path to the Claude Code CLI when AI_PROVIDER=claude_code.
  CLAUDE_CODE_BIN: z.string().default('claude'),
  // Path to the Gemini CLI when the gemini_cli engine is selected.
  GEMINI_CLI_BIN: z.string().default('gemini'),
  // Path to the Antigravity CLI when the agy_cli engine is selected.
  AGY_CLI_BIN: z.string().default('agy'),
  // Path to the Codex CLI when the codex_cli engine is selected.
  CODEX_CLI_BIN: z.string().default('codex'),
  // OpenAI-compatible API engine: any server that speaks /chat/completions
  // (OpenAI, OpenRouter, Groq, local LM Studio / Ollama).
  OPENAI_API_KEY: z.string().optional(),
  OPENAI_BASE_URL: z.string().default('https://api.openai.com/v1'),
  // Default model for the openai_api engine when the dashboard slot is empty.
  OPENAI_MODEL: z.string().default(''),
  // The local_api engine (ADR 0057): Ollama's own API on this machine, and the
  // model for an empty slot. The AI tab's Server address overrides the URL.
  OLLAMA_URL: z.string().default('http://127.0.0.1:11434'),
  LOCAL_MODEL: z.string().default(''),
  // How many jobs are classified at the same time (both providers).
  AI_CONCURRENCY: z.coerce.number().int().min(1).max(8).default(3),
  TELEGRAM_BOT_TOKEN: z.string().optional(),
  TELEGRAM_CHAT_ID: z.string().optional(),
  /** A Discord incoming webhook — the same first-boot bootstrap as the Telegram pair (ADR 0041). */
  DISCORD_WEBHOOK_URL: z.string().optional(),
  // Under `npm start` the terminal is the person's, and a line per dashboard request buried the address
  // they were told to open; warnings and errors still show, and a LOG_LEVEL set anywhere wins.
  LOG_LEVEL: z
    .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
    .default(underLauncher() ? 'warn' : 'info'),
  TZ: z.string().default('UTC'),
  MIN_FIT_SCORE: z.coerce.number().int().min(0).max(100).default(70),
  MIN_SALARY_USD: z.coerce.number().int().min(0).default(0),
  WEB_PORT: z.coerce.number().int().min(1).max(65535).default(4747),
  // Loopback by default: an unauthenticated dashboard must never land on a
  // network because a .env was missing. docker-compose sets 0.0.0.0 for the
  // container, whose published port is loopback-only; a bare `docker run`
  // needs `-e WEB_HOST=0.0.0.0` for the same reason.
  WEB_HOST: z.string().default('127.0.0.1'),
  // Names besides localhost and the bound one that the dashboard answers to,
  // comma-separated (a reverse proxy's public name; `.example.com` covers its
  // subdomains). Any other name is refused: it is what DNS rebinding looks like.
  WEB_ALLOWED_HOSTS: z.string().default(''),
  WEB_BASIC_AUTH: z
    .string()
    .optional()
    .transform((v) => (v && v.length > 0 ? v : undefined)),
  // production = one JSON object a line (the image and compose set it, for
  // `docker compose logs` and any log collector); anything else = pino-pretty,
  // for a person reading `npm start` or a dev watcher in a terminal.
  NODE_ENV: z.string().default('development'),
  // The worker touches this file every minute and the container healthcheck
  // reads its age (heartbeat.ts). compose sets it; unset, nothing is written.
  HEARTBEAT_FILE: z.string().optional(),
  // Folders a folder source may read, separated as PATH is (ADR 0062). On a
  // server these are the only ones; `npm start` also reads a folder inside
  // the home directory. Set by whoever runs the machine, never in the browser.
  APPLYPACK_INBOX_ROOTS: z.string().default(''),
  // Where the speech model of the practice answers is kept (ADR 0071). Empty:
  // `npm start` keeps it in its data folder, and a server offers none.
  APPLYPACK_SPEECH_DIR: z.string().default(''),
});

export type Config = z.infer<typeof ConfigSchema>;

/**
 * No DATABASE_URL: the built-in database `npm start` or `npm run db` runs, if
 * one was ever created (ADR 0054). Written into process.env, not only into
 * the config, because the Prisma CLI that init.ts runs reads it from there.
 */
/** Whether the URL below came from a local install's data folder rather than from the environment. */
let foundBuiltInDatabase = false;

function useBuiltInDatabaseWhenUnset(): void {
  if (process.env.DATABASE_URL?.trim()) return;
  let state: string | null = null;
  try {
    state = readFileSync(localPaths(dataDirFor(process.platform, process.env, os.homedir())).state, 'utf8');
  } catch {
    // never created: the schema below reports the missing URL
  }
  const url = resolveDatabaseUrl(undefined, state);
  if (!url) return;
  process.env.DATABASE_URL = url;
  foundBuiltInDatabase = true;
}

function loadConfig(): Config {
  useBuiltInDatabaseWhenUnset();
  const parsed = ConfigSchema.safeParse(process.env);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((i) => `  - ${i.path.join('.') || '(root)'}: ${i.message}`)
      .join('\n');
    throw new Error(`Invalid environment configuration:\n${issues}`);
  }
  return parsed.data;
}

export const config: Config = loadConfig();

/** Whether the environment (`.env`, compose) names `key` itself, rather than leaving it to the schema's default (#563). */
export function setInEnv(key: keyof Config, env: NodeJS.ProcessEnv = process.env): boolean {
  return Boolean(env[key]?.trim());
}

/**
 * True for a process of a local install that the launcher did not start: it
 * was given no database and found the built-in one through `db.json`. The
 * launcher's own children are handed the URL and say so over IPC instead
 * (`local/child.ts:underLauncher`); `local/install.ts` asks both.
 */
export const usesBuiltInDatabase: boolean = foundBuiltInDatabase;
