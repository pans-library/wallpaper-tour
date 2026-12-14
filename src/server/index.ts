import { buildApp, DEFAULT_PORT, HOST } from './app.ts';

const port = Number(process.env.PORT ?? DEFAULT_PORT);
const app = buildApp();

try {
  await app.listen({ host: HOST, port });
} catch (err) {
  app.log.error(err);
  process.exit(1);
}
