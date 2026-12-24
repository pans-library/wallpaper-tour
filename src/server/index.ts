import { buildApp, DEFAULT_PORT, HOST } from './app.ts';
import { DEFAULT_DISCONNECT_TIMEOUT_MS, parseDisconnectTimeout } from '../shared/connection.ts';
import { createI18n } from '../shared/i18n.ts';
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
const timeout = parseDisconnectTimeout(process.env.DISCONNECT_TIMEOUT);
const disconnectTimeoutMs = timeout ?? DEFAULT_DISCONNECT_TIMEOUT_MS;
const app = buildApp({ workspace, port, disconnectTimeoutMs, dev: process.env.WT_DEV === '1' });
if (timeout === null) {
  const i18n = await createI18n('en');
  app.log.warn(
    i18n.t('server.disconnectTimeoutInvalid', {
      value: process.env.DISCONNECT_TIMEOUT,
      seconds: disconnectTimeoutMs / 1000,
    }),
  );
}
for (const line of swept) app.log.info(line);

try {
  await app.listen({ host: HOST, port });
  app.log.info(`workspace: ${workspace.root}`);
} catch (err) {
  app.log.error(err);
  process.exit(1);
}
