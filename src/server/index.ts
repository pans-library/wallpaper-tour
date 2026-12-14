import { buildApp, DEFAULT_PORT, HOST } from './app.ts';
import { ensureWorkspace, resolveWorkspace } from '../shared/workspace.ts';

const port = Number(process.env.PORT ?? DEFAULT_PORT);
const workspace = resolveWorkspace();
await ensureWorkspace(workspace);
const app = buildApp({ workspace, port, dev: process.env.WT_DEV === '1' });

try {
  await app.listen({ host: HOST, port });
  app.log.info(`workspace: ${workspace.root}`);
} catch (err) {
  app.log.error(err);
  process.exit(1);
}
