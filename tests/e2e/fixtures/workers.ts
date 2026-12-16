/**
 * Stand-in workers for `test.use({ jobs: … })`, from tests/fixtures/workers/, so a job can be
 * made to stall, fail, crash or refuse to stop without a real tile build.
 */
import { fileURLToPath } from 'node:url';
import type { AppOptions } from '../../../src/server/app.ts';
import type { StandInScript } from '../../fixtures/workers/scripted.ts';

const worker = (name: string) =>
  fileURLToPath(new URL(`../../fixtures/workers/${name}`, import.meta.url));

/** Dies without a result. */
export const CRASH_WORKER = worker('crash.ts');
/** Reports 3 of 10, then ignores SIGTERM until it's killed. */
export const STUBBORN_WORKER = worker('stubborn.ts');

/** Job settings for a worker that follows `script`, with every progress report passed on. */
export function standIn(script: StandInScript): NonNullable<AppOptions['jobs']> {
  return {
    workerPath: worker('scripted.ts'),
    workerEnv: { STAND_IN_SCRIPT: JSON.stringify(script) },
    progressThrottleMs: 0,
  };
}
