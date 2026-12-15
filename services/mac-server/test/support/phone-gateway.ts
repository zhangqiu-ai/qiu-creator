import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import type { Identity } from './relay.js';

const MODULE = fileURLToPath(
  new URL('../../../../apps/mobile/modules/relay-gateway/', import.meta.url),
);

/** Builds the phone app's own Swift gateway for this Mac, with the command line its tests use. */
export function buildGateway(dir: string): string {
  const cli = path.join(dir, 'gateway-cli');
  const sources = ['RelayTrust', 'RelayGateway', 'RelayCredentialStore', 'RelayNetwork'];
  execFileSync('xcrun', [
    ...['swiftc', '-O', '-wmo', '-swift-version', '5', '-o', cli],
    ...sources.map((file) => path.join(MODULE, 'ios', `${file}.swift`)),
    path.join(MODULE, 'test/main.swift'),
  ]);
  return cli;
}

/** The gateway as it runs on the phone: its own address and secret on every start. */
export class PhoneGateway {
  private constructor(
    /** Base URL for the app's requests, with the secret prefix. */
    readonly url: string,
    private readonly child: ChildProcess,
  ) {}

  static async start(
    cli: string,
    identity: Identity,
    relay: { host: string; port: number },
  ): Promise<PhoneGateway> {
    const dir = fs.mkdtempSync(path.join(path.dirname(cli), 'gateway-'));
    const at = (file: string): string => path.join(dir, file);
    fs.writeFileSync(at('key.pem'), identity.key, { mode: 0o600 });
    fs.writeFileSync(at('cert.pem'), identity.cert);
    fs.writeFileSync(at('ca.pem'), identity.ca);
    const openssl = (...args: string[]): void => {
      execFileSync('/usr/bin/openssl', args);
    };
    openssl('x509', '-in', at('ca.pem'), '-outform', 'DER', '-out', at('ca.der'));
    openssl(
      ...['pkcs12', '-export', '-passout', 'pass:test', '-out', at('id.p12')],
      ...['-inkey', at('key.pem'), '-in', at('cert.pem')],
    );
    const child = spawn(cli, [relay.host, String(relay.port), at('ca.der'), at('id.p12')], {
      stdio: ['pipe', 'pipe', 'inherit'],
    });
    const lines = readline.createInterface({ input: child.stdout });
    const url = await new Promise<string>((resolve, reject) => {
      lines.once('line', resolve);
      child.once('exit', () => {
        reject(new Error('the gateway did not start'));
      });
    });
    return new PhoneGateway(url, child);
  }

  /** Ends at once, as when iOS kills the app. */
  async kill(): Promise<void> {
    if (this.child.exitCode !== null || this.child.signalCode !== null) return;
    const exited = new Promise((resolve) => this.child.once('exit', resolve));
    this.child.kill('SIGKILL');
    await exited;
  }
}
