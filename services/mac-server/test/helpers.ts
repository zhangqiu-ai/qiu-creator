import { ScriptedMemory } from './semantic-fixture.js';
import { MemoryPublishSecretStore } from '../src/publishing/secrets.js';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createClient, type CreatorHubClient } from '@qiu-creator/api-client';
import { MemorySecretStore } from '../src/ai/secret-store.js';
import { fixedPower } from '../src/power/power-source.js';
import { noWakeLocks } from '../src/power/sleep-guard.js';
import { buildServer, type BuildServerOptions, type CreatorHubServer } from '../src/index.js';

export const TEST_TOKEN = 'test-token-0123456789abcdef';

export interface TestServer extends CreatorHubServer {
  home: string;
  baseUrl: string;
  client: CreatorHubClient;
  close: () => Promise<void>;
}

/** Make a throwaway CREATORHUB_HOME; never the real ~/CreatorHub. */
export function makeTempHome(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'creatorhub-test-'));
}

export interface StartOptions extends Omit<BuildServerOptions, 'config'> {
  /** Reuse an existing home (restart scenarios); it is then not deleted on close. */
  home?: string;
}

/**
 * Start a server on a random port with a temp home. ffprobe is disabled
 * unless a test passes one, so results never depend on the machine.
 */
export async function startTestServer(options: StartOptions = {}): Promise<TestServer> {
  const { home: reuse, ...rest } = options;
  const home = reuse ?? makeTempHome();
  const server = await buildServer({
    memoryModel: new ScriptedMemory(),
    ffprobe: null,
    // Nor ffmpeg (QC-061): tests that need it pass a fake script.
    ffmpeg: null,
    // No daily backup timer unless a test asks for one (QC-030).
    backups: { schedule: false },
    // Never the real caffeinate in tests.
    sleep: { provider: noWakeLocks },
    ...rest,
    // Never the real Keychain. Provider adapters only reach the network when a test stores
    // a key, and those tests point them at local fake servers.
    ai: { secrets: new MemorySecretStore(), ...rest.ai },
    // QC-137: never the real Keychain for publishing secrets either.
    publishing: { secrets: new MemoryPublishSecretStore(), ...rest.publishing },
    // The relay never touches the real Keychain, the default port or a tunnel client.
    relay: { secrets: new MemoryPublishSecretStore(), port: 0, tunnel: null, ...rest.relay },
    // QC-142: never the real Vision helper unless a test passes a recognizer; fast polls.
    assetSearch: { ocr: null, pollMs: 20, ...rest.assetSearch },
    // QC-143: no real model runtime, no pmset; tests pass a fake embedder when they need one.
    semantic: { factory: null, power: fixedPower('unknown'), pollMs: 20, ...rest.semantic },
    config: { home, token: TEST_TOKEN },
  });
  const address = await server.app.listen({ host: '127.0.0.1', port: 0 });
  return {
    ...server,
    home,
    baseUrl: address,
    client: createClient({ baseUrl: address, token: TEST_TOKEN }),
    close: async () => {
      await server.app.close();
      if (reuse === undefined) fs.rmSync(home, { recursive: true, force: true });
    },
  };
}

export function authHeaders(extra: Record<string, string> = {}): Record<string, string> {
  return { authorization: `Bearer ${TEST_TOKEN}`, ...extra };
}
