// A worker that reports some progress, then ignores SIGTERM, so a cancel only ends it with the
// job runner's forced kill.
process.on('SIGTERM', () => {});
process.send?.({ type: 'progress', done: 0, total: 10 });
process.send?.({ type: 'progress', done: 3, total: 10 });
setInterval(() => {}, 1000);
