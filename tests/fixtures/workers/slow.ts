// A worker that reports some progress, then waits until it's killed.
process.send?.({ type: 'progress', done: 0, total: 10 });
process.send?.({ type: 'progress', done: 3, total: 10 });
setInterval(() => {}, 1000);
