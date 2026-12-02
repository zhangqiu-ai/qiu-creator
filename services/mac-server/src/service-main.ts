import { loadConfig, tokenFilePath } from './config.js';
import { startHost, type ServerHost } from './host.js';
import { DEFAULT_LOG_MAX_BYTES, RotatingLogFile, trimFile } from './log-file.js';

export interface RunServiceOptions {
  /** Where the log goes instead of CREATORHUB_LOG_FILE or stdout (tests). */
  logStream?: { write(line: string): unknown };
  /**
   * Install SIGINT/SIGTERM and uncaught-error handlers that exit the process
   * (main.ts). Tests leave them off and call `close()`.
   */
  processHandlers?: boolean;
}

/**
 * The service once the start guard let it through (QC-152; split out of
 * main.ts in QC-172 so main checks the guard before loading any of this):
 * loads the config, starts the host and logs the ready line with the bound
 * address (scripts/smoke-artifact.ts reads it).
 */
export async function runService(
  env: NodeJS.ProcessEnv = process.env,
  options: RunServiceOptions = {},
): Promise<ServerHost> {
  const config = loadConfig(env);
  // Logs: CREATORHUB_LOG_FILE (set by the launchd template) is capped and rotated;
  // without it the logger writes to stdout as before (development).
  const logMax = Number(env['CREATORHUB_LOG_MAX_BYTES'] ?? DEFAULT_LOG_MAX_BYTES);
  const logFile = env['CREATORHUB_LOG_FILE'];
  trimFile(env['CREATORHUB_STDERR_FILE'], logMax);
  const logStream =
    options.logStream ??
    (logFile === undefined || logFile === '' ? undefined : new RotatingLogFile(logFile, logMax));
  const host = await startHost(
    { config, logger: true, ...(logStream === undefined ? {} : { logStream }) },
    { host: config.host, port: config.port },
    (err: unknown) => {
      // A reload that cannot finish: exit so launchd starts a clean process
      // (a pending restore is applied again on that start).
      process.stderr.write(`reload failed: ${String(err)}\n`);
      process.exit(1);
    },
  );
  const log = () => host.current().app.log;

  if (options.processHandlers === true) {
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
  }

  log().info(
    {
      home: config.home,
      // The bound address (scripts/smoke-artifact.ts starts it on port 0 and reads it here).
      address: host.address,
      token:
        config.tokenSource === 'env'
          ? 'from CREATORHUB_TOKEN'
          : `from ${tokenFilePath(config.home)}`,
    },
    'creatorhub mac-server ready',
  );
  return host;
}
