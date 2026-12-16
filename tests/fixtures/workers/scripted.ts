// A worker that follows a script, given as JSON in STAND_IN_SCRIPT: it reports each
// `[done, total]` in `progress`, `stepMs` apart, then finishes, fails or waits until it's killed.

export interface StandInScript {
  progress?: [done: number, total: number][];
  /** Time between progress reports. */
  stepMs?: number;
  end: 'done' | 'fail' | 'stall';
}

const script = JSON.parse(process.env.STAND_IN_SCRIPT ?? '{"end":"stall"}') as StandInScript;
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

for (const [i, [done, total]] of (script.progress ?? []).entries()) {
  if (i > 0) await wait(script.stepMs ?? 0);
  process.send?.({ type: 'progress', done, total });
}

const exit = (code: number) => () => {
  process.exitCode = code;
  process.disconnect?.();
};
if (script.end === 'done') {
  process.send?.({ type: 'done', result: {} }, exit(0));
} else if (script.end === 'fail') {
  process.send?.(
    { type: 'error', error: { code: 'failed', message: 'Stand-in worker failure' } },
    exit(1),
  );
} else {
  setInterval(() => {}, 1000);
}
