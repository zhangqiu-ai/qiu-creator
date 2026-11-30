import { loadConfig, tokenFilePath } from './config.js';
import { startHost } from './host.js';
import { DEFAULT_LOG_MAX_BYTES, RotatingLogFile, trimFile } from './log-file.js';
import { startRefusal } from './start-guard.js';

// QC-152: never open the real ~/CreatorHub by accident (an unset CREATORHUB_HOME, or the
// real folder outside launchd). Checked before anything touches the disk.
const refusal = startRefusal();
if (refusal !== null) {
  process.stderr.write(`${refusal}\n`);
  process.exit(2);
}

const config = loadConfig();
// Logs: CREATORHUB_LOG_FILE (set by the launchd template) is capped and rotated;
// without it the logger writes to stdout as before (development).
const logMax = Number(process.env['CREATORHUB_LOG_MAX_BYTES'] ?? DEFAULT_LOG_MAX_BYTES);
const logFile = process.env['CREATORHUB_LOG_FILE'];
trimFile(process.env['CREATORHUB_STDERR_FILE'], logMax);
const host = await startHost(
  {
    config,
    logger: true,
    ...(logFile === undefined || logFile === ''
      ? {}
      : { logStream: new RotatingLogFile(logFile, logMax) }),
  },
  { host: config.host, port: config.port },
  (err: unknown) => {
    // A reload that cannot finish: exit so launchd starts a clean process
    // (a pending restore is applied again on that start).
    process.stderr.write(`reload failed: ${String(err)}\n`);
    process.exit(1);
  },
);
const log = () => host.current().app.log;

const shutdown = (signal: string): void => {
  log().info({ signal }, 'shutting down');
  host.close().then(
    () => process.exit(0),
    (err: unknown) => {
      log().error({ err }, 'error during shutdown');
      process.exit(1);
    },
  );
};
process.once('SIGINT', shutdown);
process.once('SIGTERM', shutdown);

// Log the cause before dying so launchd restarts leave a trace in the log.
// State may be inconsistent after an uncaught error, so do not keep serving.
const fatal = (kind: string) => (err: unknown) => {
  log().fatal({ err, kind }, 'fatal error, exiting');
  process.exit(1);
};
process.on('uncaughtException', fatal('uncaughtException'));
process.on('unhandledRejection', fatal('unhandledRejection'));

log().info(
  {
    home: config.home,
    // The bound address (scripts/smoke-artifact.ts starts it on port 0 and reads it here).
    address: host.address,
    token:
      config.tokenSource === 'env' ? 'from CREATORHUB_TOKEN' : `from ${tokenFilePath(config.home)}`,
  },
  'creatorhub mac-server ready',
);
