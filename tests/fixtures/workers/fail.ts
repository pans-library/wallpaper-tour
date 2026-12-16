// A worker that reports some progress, then fails the way a real job reports an error.
process.send?.({ type: 'progress', done: 0, total: 10 });
process.send?.({ type: 'progress', done: 4, total: 10 });
process.send?.(
  { type: 'error', error: { code: 'failed', message: 'Stand-in worker failure' } },
  () => {
    process.exitCode = 1;
    process.disconnect?.();
  },
);
