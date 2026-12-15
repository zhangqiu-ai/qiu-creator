import { z } from 'zod';
import type { PublishSecretStore } from '../publishing/secrets.js';
import {
  createAuthority,
  fingerprintOf,
  issueServerCertificate,
  serverCertificateFits,
  type KeyPairPem,
} from './authority.js';

/** Keychain items: one for the CA, one for the server certificate. */
const CA_KEY = 'authority';
const SERVER_KEY = 'server';

const KeyPairSchema = z.object({ key: z.string(), cert: z.string() });

/** The CA was created before, but the Keychain does not return it any more. */
export class RelayKeysMissing extends Error {}

/** The relay's CA and server keys, in the Keychain (tests inject a memory store). */
export class RelayKeyStore {
  constructor(
    private readonly secrets: PublishSecretStore,
    private readonly now: () => number,
  ) {}

  /**
   * The CA. Created on first use only: `knownFingerprint` says one existed, and
   * then a missing item (a locked Keychain looks the same) is an error. A new
   * CA would silently lock out every enrolled phone.
   */
  async authority(knownFingerprint: string | null): Promise<KeyPairPem> {
    const stored = await this.read(CA_KEY);
    if (stored !== null) return stored;
    if (knownFingerprint !== null) throw new RelayKeysMissing('the relay CA is not readable');
    return this.createAuthority();
  }

  /** Replace the CA and forget the server certificate it issued. */
  async createAuthority(): Promise<KeyPairPem> {
    const ca = await createAuthority(this.now());
    await this.secrets.set(CA_KEY, JSON.stringify(ca));
    const saved = await this.read(CA_KEY);
    if (saved === null || fingerprintOf(saved.cert) !== fingerprintOf(ca.cert)) {
      throw new RelayKeysMissing('the relay CA could not be stored');
    }
    await this.secrets.delete(SERVER_KEY);
    return ca;
  }

  /** The server certificate for `host`, issued again when needed. */
  async server(ca: KeyPairPem, host: string): Promise<KeyPairPem> {
    const stored = await this.read(SERVER_KEY);
    if (stored !== null && (await serverCertificateFits(stored, ca, host, this.now()))) {
      return stored;
    }
    const issued = await issueServerCertificate(ca, host, this.now());
    await this.secrets.set(SERVER_KEY, JSON.stringify(issued));
    return issued;
  }

  private async read(key: string): Promise<KeyPairPem | null> {
    const raw = await this.secrets.get(key);
    if (raw === null) return null;
    try {
      return KeyPairSchema.parse(JSON.parse(raw));
    } catch {
      // Never put the stored text in an error: it holds a private key.
      throw new RelayKeysMissing('a relay key in the Keychain is damaged');
    }
  }
}
