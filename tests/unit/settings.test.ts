import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createI18n } from '../../src/shared/i18n.ts';
import {
  CONFIG_FILE,
  errorKey,
  readSettings,
  SettingsError,
  workerEnv,
  workerSettings,
} from '../../src/shared/settings.ts';
import { workspaceAt } from '../../src/shared/workspace.ts';

describe('settings', () => {
  let checkout: string;
  let file: string;
  beforeEach(() => {
    checkout = mkdtempSync(join(tmpdir(), 'wt-settings-'));
    file = join(checkout, CONFIG_FILE);
  });
  afterEach(() => rmSync(checkout, { recursive: true, force: true }));

  const config = (content: unknown) =>
    writeFileSync(file, typeof content === 'string' ? content : JSON.stringify(content));
  const read = (env: Record<string, string> = {}) =>
    readSettings(env, { checkout, cwd: '/some/where' });

  /** The messages for what's wrong, as they are printed. */
  async function errors(env: Record<string, string> = {}): Promise<string[]> {
    const { t } = await createI18n();
    try {
      read(env);
    } catch (err) {
      if (err instanceof SettingsError) {
        return err.problems.map(({ key, params }) => t(errorKey(key), params));
      }
      throw err;
    }
    return [];
  }

  it('has a default for everything, and needs no file', () => {
    expect(read()).toEqual({
      workspace: workspaceAt(join(checkout, 'workspace')),
      port: 4317,
      disconnectTimeoutMs: 10_000,
      dev: false,
    });
  });

  it('takes this checkout by default', () => {
    // Whatever this checkout's own config.json says about the workspace, the variable wins.
    expect(readSettings({ WORKSPACE: '/w' }).workspace.root).toBe('/w');
  });

  it('reads the file, and a variable overrides it one setting at a time', () => {
    config({ workspace: '/from/file', port: 5000, disconnectTimeout: 30 });
    expect(read()).toMatchObject({
      workspace: { root: '/from/file' },
      port: 5000,
      disconnectTimeoutMs: 30_000,
    });
    expect(read({ PORT: '6000' })).toMatchObject({
      workspace: { root: '/from/file' },
      port: 6000,
      disconnectTimeoutMs: 30_000,
    });
    expect(read({ WORKSPACE: '/from/env', DISCONNECT_TIMEOUT: '1.5' })).toMatchObject({
      workspace: { root: '/from/env' },
      port: 5000,
      disconnectTimeoutMs: 1500,
    });
    expect(read({ WORKSPACE: ' ', PORT: '', DISCONNECT_TIMEOUT: '' })).toEqual(read());
  });

  it('takes a relative folder from the file, or from where the command runs', () => {
    config({ workspace: 'tours-here' });
    expect(read().workspace.root).toBe(join(checkout, 'tours-here'));
    expect(read({ WORKSPACE: 'mine' }).workspace.root).toBe('/some/where/mine');
  });

  it('expands ~ in both', () => {
    config({ workspace: '~/Pictures/tours' });
    expect(read().workspace.root).toBe(join(homedir(), 'Pictures/tours'));
    expect(read({ WORKSPACE: '~' }).workspace.root).toBe(homedir());
    expect(read({ WORKSPACE: '/a/~b' }).workspace.root).toBe('/a/~b');
  });

  it.each([
    ['PORT', ['0', '65536', '43.5', 'http']],
    ['DISCONNECT_TIMEOUT', ['0', '-5', 'ten', '10s', '3601', 'NaN', 'Infinity']],
  ])('refuses a bad %s, naming it and the value', async (variable, values) => {
    for (const value of values) {
      const found = await errors({ [variable]: value });
      expect(found, value).toHaveLength(1);
      expect(found[0]).toContain(`${variable} is ${value}, but it must be`);
    }
  });

  it('refuses bad values in the file, all at once, even under a variable', async () => {
    config({ workspace: 7, port: '4317', disconnectTimeout: null });
    expect(await errors({ PORT: '5000' })).toEqual([
      `${file}: workspace is 7, but it must be the path of a folder.`,
      `${file}: port is "4317", but it must be a whole number from 1 to 65535.`,
      `${file}: disconnectTimeout is null, but it must be a number of seconds from 1 to 3600.`,
    ]);
  });

  it('refuses a name it does not know', async () => {
    config({ prot: 5000 });
    expect(await errors()).toEqual([
      `${file}: there is no setting called prot. The settings are: workspace, port, disconnectTimeout.`,
    ]);
  });

  it('refuses a file that is not a JSON object, or that it cannot read', async () => {
    config('{ "port": 5000, }');
    expect((await errors())[0]).toContain(`${file} isn't valid JSON.`);
    for (const content of ['[]', 'null', '5000']) {
      config(content);
      expect(await errors()).toEqual([
        `${file} must be a JSON object: settings inside one pair of braces.`,
      ]);
    }
    rmSync(file);
    mkdirSync(file);
    expect((await errors())[0]).toContain(`${file} couldn't be read.`);
  });

  it('gives a worker its settings through its environment alone', () => {
    const ws = workspaceAt('/w');
    expect(workerSettings(workerEnv(ws, 250))).toEqual({ workspace: ws, progressMs: 250 });
    expect(() => workerSettings({})).toThrow('WORKSPACE');
  });

  it.each(['src/server/index.ts', 'src/jobs/tile-cli.ts', 'src/jobs/doctor-cli.ts'])(
    '%s says what is wrong and stops',
    (program) => {
      const { status, stdout, stderr } = spawnSync(process.execPath, [program], {
        cwd: resolve(import.meta.dirname, '../..'),
        env: { ...process.env, WORKSPACE: join(checkout, 'ws'), PORT: 'http' },
        encoding: 'utf8',
      });
      expect(status).toBe(1);
      expect(stderr).toContain('PORT is http, but it must be a whole number from 1 to 65535.');
      expect(stdout).toBe('');
    },
  );

  it('is documented in the README, name, variable and default', () => {
    const readme = readFileSync(resolve(import.meta.dirname, '../../README.md'), 'utf8');
    for (const [name, variable, value] of [
      ['workspace', 'WORKSPACE', 'workspace/'],
      ['port', 'PORT', '4317'],
      ['disconnectTimeout', 'DISCONNECT_TIMEOUT', '10'],
    ]) {
      expect(readme).toMatch(new RegExp(`\\| \`${name}\` +\\| \`${variable}\` +\\| \`${value}\``));
    }
  });
});
