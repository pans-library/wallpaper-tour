/**
 * The app's settings, and the only place they are read. Node only (server, jobs and CLIs); the
 * page gets what it needs from `/api/health`.
 *
 * Each user setting comes from its environment variable, else from `config.json` at the top of
 * the checkout, else from its default. People write that file; the app only ever reads it.
 * README.md, "Settings", lists them.
 */
import { readFileSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEFAULT_DISCONNECT_TIMEOUT_MS } from './connection.ts';
import { workspaceAt, type Workspace } from './workspace.ts';

export const CONFIG_FILE = 'config.json';
export const DEFAULT_PORT = 4317;

const CHECKOUT = fileURLToPath(new URL('../../', import.meta.url));

export interface Settings {
  workspace: Workspace;
  /** The port the app is served on. */
  port: number;
  /** How long a page waits without contact before it says it is disconnected. */
  disconnectTimeoutMs: number;
  /** Also accept changes from the Vite dev server (`npm run dev`). */
  dev: boolean;
}

/** One thing wrong with the settings: a message key under `settings.error`, and its values. */
export interface SettingsProblem {
  key: string;
  params: Record<string, string>;
}

export class SettingsError extends Error {
  readonly problems: SettingsProblem[];
  constructor(problems: SettingsProblem[]) {
    super(problems.map((p) => `${p.key} ${JSON.stringify(p.params)}`).join('\n'));
    this.name = 'SettingsError';
    this.problems = problems;
  }
}

type Env = Record<string, string | undefined>;

/** The user settings: the name in the file, the environment variable, and what a value may be. */
const USER_SETTINGS = {
  workspace: {
    env: 'WORKSPACE',
    // Full paths only: what a relative one or `~` means depends on who reads it.
    valid: (v: unknown) => typeof v === 'string' && isAbsolute(v),
    number: false,
  },
  port: {
    env: 'PORT',
    valid: (v: unknown) => Number.isInteger(v) && (v as number) >= 1 && (v as number) <= 65535,
    number: true,
  },
  disconnectTimeout: {
    env: 'DISCONNECT_TIMEOUT',
    valid: (v: unknown) => typeof v === 'number' && v >= 1 && v <= 3600,
    number: true,
  },
} as const;

type Name = keyof typeof USER_SETTINGS;
const NAMES = Object.keys(USER_SETTINGS) as Name[];

export interface ReadOptions {
  /** The checkout whose `config.json` and default workspace count; this one by default. */
  checkout?: string;
}

/** Reads the settings, or throws a SettingsError that lists everything wrong with them. */
export function readSettings(
  env: Env = process.env,
  { checkout = CHECKOUT }: ReadOptions = {},
): Settings {
  const problems: SettingsProblem[] = [];
  const file = join(checkout, CONFIG_FILE);
  const config = readConfig(file, problems);

  const pick = (name: Name): unknown => {
    const { env: variable, valid, number } = USER_SETTINGS[name];
    const check = (value: unknown, setting: string, written: string) => {
      if (!valid(value)) problems.push({ key: name, params: { setting, value: written } });
    };
    // Checked even when the variable overrides it, so that a mistake there doesn't lie in wait.
    if (name in config) check(config[name], `${file}: ${name}`, JSON.stringify(config[name]));
    const text = env[variable]?.trim();
    if (text) {
      const value = number ? Number(text) : text;
      check(value, variable, text);
      return value;
    }
    return config[name];
  };

  const workspace = pick('workspace');
  const port = pick('port');
  const disconnectTimeout = pick('disconnectTimeout');
  if (problems.length > 0) throw new SettingsError(problems);

  return {
    workspace: workspaceAt((workspace as string | undefined) ?? join(checkout, 'workspace')),
    port: (port as number | undefined) ?? DEFAULT_PORT,
    disconnectTimeoutMs: disconnectTimeout
      ? Math.round((disconnectTimeout as number) * 1000)
      : DEFAULT_DISCONNECT_TIMEOUT_MS,
    dev: env.WT_DEV === '1',
  };
}

/** Reads the settings for a program's start; anything wrong is printed and ends the program. */
export async function startSettings(): Promise<Settings> {
  try {
    return readSettings();
  } catch (err) {
    if (!(err instanceof SettingsError)) throw err;
    const { createI18n } = await import('./i18n.ts');
    const { t } = await createI18n();
    console.error(t('settings.error.title'));
    for (const { key, params } of err.problems) console.error(`  ${t(errorKey(key), params)}`);
    process.exit(1);
  }
}

/** The message for a problem. */
export function errorKey(key: string): string {
  return `settings.error.${key}`;
}

/** The variables a job's worker process gets from the server that starts it. */
export function workerEnv(workspace: Workspace, progressMs: number): Record<string, string> {
  return { WORKSPACE: workspace.root, WT_PROGRESS_MS: String(progressMs) };
}

/**
 * A worker's settings, from `workerEnv` alone. It doesn't read the file, which may have been
 * edited since the server started: a job runs in the workspace of the server that started it.
 */
export function workerSettings(env: Env = process.env): {
  workspace: Workspace;
  progressMs: number;
} {
  if (!env.WORKSPACE) throw new Error('a worker needs WORKSPACE');
  return { workspace: workspaceAt(env.WORKSPACE), progressMs: Number(env.WT_PROGRESS_MS ?? 1000) };
}

/** The file's settings; none when there is no file. */
function readConfig(file: string, problems: SettingsProblem[]): Record<string, unknown> {
  let text: string;
  try {
    text = readFileSync(file, 'utf8');
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
      problems.push({ key: 'unreadable', params: { file, detail: (err as Error).message } });
    }
    return {};
  }
  let config: unknown;
  try {
    config = JSON.parse(text);
  } catch (err) {
    problems.push({ key: 'notJson', params: { file, detail: (err as Error).message } });
    return {};
  }
  if (typeof config !== 'object' || config === null || Array.isArray(config)) {
    problems.push({ key: 'notObject', params: { file } });
    return {};
  }
  for (const name of Object.keys(config)) {
    if (!(NAMES as string[]).includes(name)) {
      problems.push({ key: 'unknown', params: { file, name, names: NAMES.join(', ') } });
    }
  }
  return { ...config };
}
