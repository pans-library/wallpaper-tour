import { buildApp, DEFAULT_PORT, HOST } from './app.ts';
import { ensureWorkspace, resolveWorkspace } from '../shared/workspace.ts';
import { sweepLeftovers } from './sweep.ts';

const port = Number(process.env.PORT ?? DEFAULT_PORT);
const workspace = resolveWorkspace();
await ensureWorkspace(workspace);
// Before this server can start a job, so every `.tmp-*` folder is a leftover. Unless the app is
// already running on this port: its jobs may be building, and this start fails on the port.
const alreadyRunning = await fetch(`http://${HOST}:${port}/api/health`, {
  signal: AbortSignal.timeout(1000),
}).then(
  () => true,
  () => false,
);
const swept = alreadyRunning ? [] : (await sweepLeftovers(workspace)).lines;
const app = buildApp({ workspace, port, dev: process.env.WT_DEV === '1' });
for (const line of swept) app.log.info(line);

try {
  await app.listen({ host: HOST, port });
  app.log.info(`workspace: ${workspace.root}`);
} catch (err) {
  app.log.error(err);
  process.exit(1);
}
