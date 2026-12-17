// The development service a question runs against, on a throwaway home, with
// its clock at BOT_EVAL_NOW (clock.mjs is preloaded). Started by harness.ts.
// Nothing here can reach the user's library, accounts, Trash or phone:
//  - the home must be one the harness made (`bot-eval-…` under the temp folder);
//  - the relay, publishing sends, backups and semantic model are off;
//  - AI goes to the local fake. Only with BOT_EVAL_REAL=1 (run.ts sets it after
//    --confirm) are keys read, by the service itself, from the Keychain; they
//    are never written, printed or passed to the runner.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AiProvider } from '../../packages/contracts/src/index.js';
import {
  KeychainSecretStore,
  MemorySecretStore,
  type SecretStore,
} from '../../services/mac-server/src/ai/secret-store.js';
import { openLedger } from '../ai-budget/ledger.mjs';
import { metered } from '../ai-budget/meter.js';
import { isThinking, thinkingAs } from '../ai-budget/thinking.js';
import { buildServer } from '../../services/mac-server/src/index.js';
import { fixedPower } from '../../services/mac-server/src/power/power-source.js';
import { noWakeLocks } from '../../services/mac-server/src/power/sleep-guard.js';
import { MemoryPublishSecretStore } from '../../services/mac-server/src/publishing/secrets.js';

const home = fs.realpathSync(process.env['CREATORHUB_HOME'] ?? '');
const temp = fs.realpathSync(os.tmpdir());
if (!home.startsWith(path.join(temp, 'bot-eval-')))
  throw new Error(`refusing ${home}: not a folder the evaluation made`);
const token = process.env['CREATORHUB_TOKEN'] ?? '';
const real = process.env['BOT_EVAL_REAL'] === '1';
const fake = process.env['BOT_EVAL_FAKE_AI'] ?? '';
if (token === '' || real === (fake !== '')) throw new Error('start this through run.ts');

const thinking = process.env['BOT_EVAL_THINKING'];
if (isThinking(thinking)) globalThis.fetch = thinkingAs(globalThis.fetch, thinking);
const ledger = process.env['BOT_EVAL_LEDGER'] ?? '';
if (ledger !== '')
  globalThis.fetch = metered(globalThis.fetch, {
    ledger: openLedger(ledger),
    run: process.env['BOT_EVAL_RUN'] ?? '',
    model: process.env['BOT_EVAL_MODEL'] ?? '',
    ...(real ? {} : { origins: [fake] }),
  });
else if (real) throw new Error('real calls only with the ledger');

/** Reads the Keychain like the app; a write or delete stays in this process. */
class ReadOnlyKeys implements SecretStore {
  private readonly keychain = new KeychainSecretStore();
  get(provider: AiProvider): Promise<string | null> {
    return this.keychain.get(provider);
  }
  set(): Promise<void> {
    return Promise.reject(new Error('the evaluation never stores keys'));
  }
  delete(): Promise<boolean> {
    return Promise.reject(new Error('the evaluation never deletes keys'));
  }
}

/** 「移到垃圾桶」 stays in the throwaway home. */
const trash = {
  moveToTrash: async (file: string): Promise<void> => {
    if (!path.resolve(file).startsWith(home + path.sep)) throw new Error('outside the home');
    const dir = path.join(home, '.trash');
    await fs.promises.mkdir(dir, { recursive: true });
    await fs.promises.rename(file, path.join(dir, `${String(Date.now())}-${path.basename(file)}`));
  },
};

const server = await buildServer({
  config: { home, token },
  ffprobe: null,
  ffmpeg: null,
  backups: { schedule: false },
  sleep: { provider: noWakeLocks },
  ai: real
    ? { secrets: new ReadOnlyKeys() }
    : {
        secrets: new MemorySecretStore(),
        baseUrls: {
          anthropic: fake,
          openai: `${fake}/v1`,
          gemini: fake,
          'new-api': `${fake}/v1`,
        },
        retryBaseMs: 50,
        pollMs: 20,
      },
  publishing: { secrets: new MemoryPublishSecretStore(), start: false },
  relay: { disabled: true, tunnel: null, secrets: new MemoryPublishSecretStore() },
  assetSearch: { ocr: null },
  semantic: { factory: null, power: fixedPower('unknown'), start: false },
  assetLibrary: { trash },
  workTrash: { trash },
});
// Any free port, or the one serve.ts was asked for.
const port = Number(process.env['BOT_EVAL_PORT'] ?? 0);
if (!Number.isInteger(port) || port === 7420 || port === 7421)
  throw new Error('7420 and 7421 belong to the real service');
const address = await server.app.listen({ host: '127.0.0.1', port });
process.stdout.write(`ready ${address}\n`);

const stop = (): void => {
  void server.app.close().finally(() => process.exit(0));
};
process.once('SIGTERM', stop);
process.once('SIGINT', stop);
// The harness holds our stdin; when it dies, so do we.
process.stdin.on('end', stop).resume();
