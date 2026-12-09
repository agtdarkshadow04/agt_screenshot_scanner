import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildApp } from './app';
import { ConfigError, loadConfig } from './config';
import type { AppContext } from './context';
import { OperationLock } from './dataWrite';
import { openDatabase } from './db';
import type { Db, Migration } from './db';
import { LogStore, createLogger } from './logs';
import { getAdmin } from './repository';
import { logStartup, readSetupPassword, restoreFailedError } from './startup';

function appVersion(root: string): string {
  try {
    return (JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')) as { version: string }).version;
  } catch {
    return '0.0.0';
  }
}

/** Ends startup with one line on stderr and exit code 1 (SRV-8). */
function refuse(error: unknown): never {
  console.error(`Refusing to start: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
}

async function main() {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const root = path.resolve(here, '..');
  const configPath = path.resolve(process.env.AGT_SCREENSHOT_SCANNER_CONFIG_FILE ?? 'config.yaml');
  let config;
  try {
    config = loadConfig(configPath, { AGT_SCREENSHOT_SCANNER_SERVER_HOST: process.env.AGT_SCREENSHOT_SCANNER_SERVER_HOST });
  } catch (error) {
    if (error instanceof ConfigError) {
      console.error(`Refusing to start: ${error.message}`);
      process.exit(1);
    }
    throw error;
  }

  const restoreFailed = restoreFailedError(config.dataDir);
  if (restoreFailed) {
    console.error(`Refusing to start: ${restoreFailed}`);
    process.exit(1);
  }

  // A database or log store this version cannot open (a newer schema after a rollback, a damaged or unreadable file)
  // is one clear line and exit 1, not a stack trace (SRV-8).
  let logs: LogStore;
  let db: Db;
  const logMigrations: Migration[] = [];
  const migrations: Migration[] = [];
  try {
    logs = LogStore.open(config.logDatabaseFile, (migration) => logMigrations.push(migration));
    db = openDatabase(config.databaseFile, { onMigration: (migration) => migrations.push(migration) });
  } catch (error) {
    refuse(error);
  }
  const setupPassword = readSetupPassword(process.env.AGT_SCREENSHOT_SCANNER_SETUP_PASSWORD, getAdmin(db) !== null);
  if (setupPassword.error) {
    console.error(`Refusing to start: ${setupPassword.error}`);
    process.exit(1);
  }
  const context: AppContext = {
    config,
    db,
    logs,
    setupPassword: setupPassword.value,
    operation: new OperationLock(),
    version: appVersion(root),
  };
  // stdout follows server.logLevel; the server log gets info and above (LOG-5).
  const logger = createLogger(logs, config.logLevel);
  const app = await buildApp(context, {
    logger,
    staticDir: path.resolve(process.env.AGT_SCREENSHOT_SCANNER_STATIC_DIR ?? path.join(root, 'dist')),
  });

  const shutdown = async (signal: string) => {
    app.log.info({ source: 'shutdown', signal }, `Shutting down (${signal}).`);
    await app.close();
    context.db.close();
    context.logs.close();
    process.exit(0);
  };
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));

  let address: string;
  try {
    address = await app.listen({ host: config.host, port: config.port });
  } catch (error) {
    refuse(error);
  }
  logStartup(app.log, context, { migrations, logMigrations, address });
}

main().catch(refuse);
