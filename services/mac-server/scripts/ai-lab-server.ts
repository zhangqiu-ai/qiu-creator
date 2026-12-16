// Dev service for an AI-lab working copy of the library (QC-271).
// Started by scripts/ai-lab/start.sh. Never a packaged server.mjs.
//
// Everything that could reach the user's phone, accounts or Keychain is cut
// here as well as in the copy's database:
//  - the relay never listens and never starts frpc (`disabled`, no tunnel);
//  - AI keys and publishing secrets come from files inside the lab, not from
//    the macOS Keychain (nothing is read, written or deleted there);
//  - publishing sends stay queued (`start: false`).
import fs from 'node:fs';
import path from 'node:path';
import type { AiProvider } from '@qiu-creator/contracts';
import { loadConfig } from '../src/config.js';
import type { SecretStore } from '../src/ai/secret-store.js';
import { MemoryPublishSecretStore } from '../src/publishing/secrets.js';
import { startHost } from '../src/host.js';

const labHome = process.env['AI_LAB_HOME'];
const home = process.env['CREATORHUB_HOME'];
if (labHome === undefined || labHome === '' || home === undefined || home === '') {
  throw new Error('start through scripts/ai-lab/start.sh (AI_LAB_HOME and CREATORHUB_HOME)');
}
const labReal = fs.realpathSync(labHome);
const homeReal = fs.realpathSync(home);
if (!homeReal.startsWith(labReal + path.sep + 'work' + path.sep)) {
  throw new Error(`CREATORHUB_HOME ${homeReal} is not under ${labReal}/work`);
}
const port = Number(process.env['CREATORHUB_PORT']);
if (!Number.isInteger(port) || port === 7420 || port === 7421 || port <= 0) {
  throw new Error('refusing this port (7420 and 7421 belong to the real service)');
}

/**
 * AI keys in `<lab>/ai-secrets.json` (mode 0600, `{ "<provider>": "<value>" }`,
 * the same strings the Keychain would hold). Setting or removing a key only
 * edits this file.
 */
class LabSecretStore implements SecretStore {
  private readonly file = path.join(labReal, 'ai-secrets.json');
  private read(): Record<string, string> {
    try {
      return JSON.parse(fs.readFileSync(this.file, 'utf8')) as Record<string, string>;
    } catch {
      return {};
    }
  }
  private write(values: Record<string, string>): void {
    fs.writeFileSync(this.file, JSON.stringify(values), { mode: 0o600 });
  }
  get(provider: AiProvider): Promise<string | null> {
    return Promise.resolve(this.read()[provider] ?? null);
  }
  set(provider: AiProvider, value: string): Promise<void> {
    this.write({ ...this.read(), [provider]: value });
    return Promise.resolve();
  }
  delete(provider: AiProvider): Promise<boolean> {
    const values = this.read();
    const had = provider in values;
    this.write(Object.fromEntries(Object.entries(values).filter(([key]) => key !== provider)));
    return Promise.resolve(had);
  }
}

const config = loadConfig(process.env);
const host = await startHost(
  {
    config,
    logger: true,
    relay: { disabled: true, tunnel: null, secrets: new MemoryPublishSecretStore() },
    publishing: { secrets: new MemoryPublishSecretStore(), start: false },
    ai: { secrets: new LabSecretStore() },
  },
  { host: '127.0.0.1', port },
  (err: unknown) => {
    process.stderr.write(`reload failed: ${String(err)}\n`);
    process.exit(1);
  },
);
fs.writeFileSync(path.join(homeReal, '.pid'), String(process.pid));
process.stdout.write(`ai-lab service ready: ${host.address} home=${homeReal}\n`);
const stop = (): void => {
  void host.close().finally(() => {
    fs.rmSync(path.join(homeReal, '.pid'), { force: true });
    process.exit(0);
  });
};
process.once('SIGINT', stop);
process.once('SIGTERM', stop);
