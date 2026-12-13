import { apiConfig } from '@runsphere/config';
import { createDatabase, defaultDatabaseUrl, prepareSchema } from '@runsphere/db';
import { buildApp } from './app.js';

const db = createDatabase(defaultDatabaseUrl(process.env));
await prepareSchema(db, process.env);
const app = buildApp({ config: apiConfig, db });
await app.listen({ host: apiConfig.host, port: apiConfig.port });

// Stop taking requests and allow in-flight handlers to return their connections.
let stopping = false;
const shutdown = async () => {
  if (stopping) return;
  stopping = true;
  try {
    await app.close();
  } finally {
    await db.end();
  }
};
process.once('SIGTERM', shutdown);
process.once('SIGINT', shutdown);
