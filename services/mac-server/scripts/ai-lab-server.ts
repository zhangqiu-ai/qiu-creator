// Dev service for an AI-lab working copy of the library (QC-271).
// Started by scripts/ai-lab/start.sh. Never a packaged server.mjs.
//
// Everything that could reach the user's phone, accounts or Keychain is cut
// here as well as in the copy's database:
//  - the relay never listens and never starts frpc (`disabled`, no tunnel);
//  - AI keys are read from the Keychain on demand like the real app; writes and
//    deletes stay in memory. Publishing and relay secrets are in memory;
//  - "move to Trash" moves into the copy's own .lab-trash;
//  - publishing sends stay queued (`start: false`).
import fs from 'node:fs';
import path from 'node:path';
import type { AiProvider } from '@qiu-creator/contracts';
import { loadConfig } from '../src/config.js';
import { KeychainSecretStore, type SecretStore } from '../src/ai/secret-store.js';
import { LabTrash } from './ai-lab-trash.js';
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
 * AI keys are read from the Keychain, as the real app does, only when a call
 * needs them. Writes and deletes stay in memory and never reach the Keychain
 * (a deleted key reads as missing for this run only).
 */
class LabSecretStore implements SecretStore {
  private readonly real = new KeychainSecretStore();
  private readonly overlay = new Map<AiProvider, string | null>();
  async get(provider: AiProvider): Promise<string | null> {
    if (this.overlay.has(provider)) return this.overlay.get(provider) ?? null;
    return this.real.get(provider);
  }
  set(provider: AiProvider, value: string): Promise<void> {
    this.overlay.set(provider, value);
    return Promise.resolve();
  }
  async delete(provider: AiProvider): Promise<boolean> {
    const had = (await this.get(provider)) !== null;
    this.overlay.set(provider, null);
    return had;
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
    assetLibrary: { trash: new LabTrash(homeReal) },
    workTrash: { trash: new LabTrash(homeReal) },
  },
  { host: '127.0.0.1', port },
  (err: unknown) => {
    process.stderr.write(`reload failed: ${String(err)}\n`);
    process.exit(1);
  },
);
const hostsFile = process.env['AI_LAB_HOSTS_FILE'];
if (hostsFile !== undefined && hostsFile !== '') {
  // The relay host of the stored New API credential (hostname only) joins the allowlist.
  void host
    .current()
    .ai.loadNewApiBaseUrl()
    .then(() => {
      const hostname = host.current().ai.providerStatus('new-api');
      const name = 'base_url_host' in hostname ? hostname.base_url_host : null;
      if (typeof name === 'string' && name !== '') fs.appendFileSync(hostsFile, `${name}\n`);
    });
}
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
