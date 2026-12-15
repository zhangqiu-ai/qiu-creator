import {
  createHash,
  createHmac,
  createPublicKey,
  randomBytes,
  randomUUID,
  timingSafeEqual,
  verify,
} from 'node:crypto';
import {
  DeviceCertificateSchema,
  relayCodeIdInput,
  relayEnrollMessage,
  relayEnrollResponseMessage,
  relayRenewMessage,
  type DeviceCertificate,
  type EnrollDeviceCertificateRequest,
  type EnrollDeviceCertificateResponse,
  type RelayEndpoint,
  type RenewDeviceCertificateRequest,
  type RenewDeviceCertificateResponse,
} from '@qiu-creator/contracts';
import type { Db } from '../db/database.js';
import { notFound, ServiceError } from '../errors.js';
import type { IssuedCertificate, KeyPairPem } from './authority.js';

const DAY_MS = 24 * 60 * 60 * 1000;
export const CODE_TTL_MS = 5 * 60 * 1000;
export const RENEW_AFTER_MS = 60 * DAY_MS;
const MAX_ACTIVE_CODES = 5;
/** Crockford base32, the alphabet of `RelayCodeSchema`. */
const CODE_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const CODE_LENGTH = 26;

interface CertificateRow {
  id: string;
  device_id: string;
  serial: string;
  fingerprint: string;
  public_key: string;
  created_at: string;
  expires_at: string;
  first_used_at: string | null;
  last_used_at: string | null;
  superseded_at: string | null;
  revoked_at: string | null;
}

/** A certificate that may open a relay connection right now. */
export interface UsableCertificate {
  id: string;
  deviceId: string;
  serial: string;
}

interface ActiveCode {
  code: string;
  id: string;
  expiresAt: number;
}

/** What issuing needs; loaded only when a certificate is issued. */
export interface Issuer {
  ca: KeyPairPem;
  caDer: Buffer;
  relay: RelayEndpoint;
  issue(publicKey: Buffer, deviceId: string): Promise<IssuedCertificate>;
}

function newCode(): string {
  // 32 symbols, so the low five bits of each random byte are unbiased.
  return [...randomBytes(CODE_LENGTH)].map((b) => CODE_ALPHABET[b & 31]).join('');
}

const codeId = (code: string): string =>
  createHash('sha256').update(relayCodeIdInput(code)).digest('hex').slice(0, 16);

const hmac = (code: string, message: string): Buffer =>
  createHmac('sha256', code).update(message).digest();

/** DER ECDSA-SHA256 by the owner of an uncompressed P-256 point; false for a point off the curve. */
function signedBy(publicKey: string, message: string, signature: string): boolean {
  const point = Buffer.from(publicKey, 'base64');
  try {
    const key = createPublicKey({
      format: 'jwk',
      key: {
        kty: 'EC',
        crv: 'P-256',
        x: point.subarray(1, 33).toString('base64url'),
        y: point.subarray(33, 65).toString('base64url'),
      },
    });
    return verify('sha256', Buffer.from(message), key, Buffer.from(signature, 'base64'));
  } catch {
    return false;
  }
}

/**
 * Device certificates for the relay (docs/mobile-relay-plan.md §4): enrollment
 * with a one-time code, renewal, revocation. SQLite is the authority on every
 * connection: a certificate it does not list as usable is refused even though
 * the CA signed it. Private keys stay on the phone.
 */
export class DeviceCertificateService {
  private readonly codes: ActiveCode[] = [];
  private readonly listeners = new Set<(certificateIds: readonly string[]) => void>();

  constructor(
    private readonly db: Db,
    private readonly now: () => number = Date.now,
  ) {}

  /** Called with certificates that just stopped being usable, to cut their connections. */
  onWithdrawn(listener: (certificateIds: readonly string[]) => void): void {
    this.listeners.add(listener);
  }

  createCode(): { code: string; expires_at: string } {
    this.pruneCodes();
    const code = newCode();
    const expiresAt = this.now() + CODE_TTL_MS;
    this.codes.push({ code, id: codeId(code), expiresAt });
    while (this.codes.length > MAX_ACTIVE_CODES) this.codes.shift();
    return { code, expires_at: new Date(expiresAt).toISOString() };
  }

  /** Codes shown with an old address or CA would enroll a phone with the wrong one. */
  dropCodes(): void {
    this.codes.length = 0;
  }

  async enroll(
    deviceId: string,
    input: EnrollDeviceCertificateRequest,
    issuer: Issuer,
  ): Promise<EnrollDeviceCertificateResponse> {
    const message = relayEnrollMessage({ device_id: deviceId, ...input });
    if (!signedBy(input.public_key, message, input.signature)) throw badSignature();
    this.pruneCodes();
    const index = this.codes.findIndex((c) => c.id === input.code_id);
    const active = this.codes[index];
    if (
      active === undefined ||
      !timingSafeEqual(hmac(active.code, message), Buffer.from(input.mac, 'base64'))
    ) {
      throw new ServiceError(403, 'invalid_relay_code', 'the code is invalid or expired');
    }
    // Used up before anything asynchronous, so two requests cannot share it.
    this.codes.splice(index, 1);
    const issued = await issuer.issue(Buffer.from(input.public_key, 'base64'), deviceId);
    const certificate = this.store(deviceId, input.public_key, issued);
    const body = {
      certificate_der: issued.der.toString('base64'),
      ca_der: issuer.caDer.toString('base64'),
      relay: issuer.relay,
    };
    const mac = hmac(
      active.code,
      relayEnrollResponseMessage({ device_id: deviceId, nonce: input.nonce, ...body }),
    ).toString('base64');
    return { certificate, ...body, mac };
  }

  async renew(
    deviceId: string,
    input: RenewDeviceCertificateRequest,
    issuer: Issuer,
  ): Promise<RenewDeviceCertificateResponse> {
    const message = relayRenewMessage({ device_id: deviceId, ...input });
    if (!signedBy(input.public_key, message, input.signature)) throw badSignature();
    const requireCurrent = (): void => {
      const current = this.row(input.certificate_id);
      if (
        current === undefined ||
        current.device_id !== deviceId ||
        this.usable(current.serial, current.fingerprint) === null ||
        current.public_key === input.public_key ||
        !signedBy(current.public_key, message, input.current_signature)
      ) {
        throw new ServiceError(
          403,
          'relay_certificate_invalid',
          'this certificate cannot be renewed; enroll again at home',
        );
      }
    };
    requireCurrent();
    const issued = await issuer.issue(Buffer.from(input.public_key, 'base64'), deviceId);
    // Revoked while the new one was being signed: do not bring the access back.
    requireCurrent();
    return {
      certificate: this.store(deviceId, input.public_key, issued),
      certificate_der: issued.der.toString('base64'),
    };
  }

  /** The connection's certificate, if it may be used now. */
  usable(serial: string, fingerprint: string): UsableCertificate | null {
    const row = this.db
      .prepare<[string, string, string], CertificateRow>(
        `SELECT c.* FROM device_certificates c JOIN paired_devices d ON d.id = c.device_id
         WHERE c.serial = ? AND c.fingerprint = ? AND c.expires_at > ?
           AND c.revoked_at IS NULL AND c.superseded_at IS NULL AND d.revoked_at IS NULL`,
      )
      .get(serial, fingerprint, this.iso());
    return row === undefined ? null : { id: row.id, deviceId: row.device_id, serial: row.serial };
  }

  /**
   * A request with this certificate and its device's token got through. The
   * first time, the device's older certificates stop working.
   */
  markUsed(certificateId: string): void {
    const row = this.row(certificateId);
    if (row === undefined) return;
    const now = this.iso();
    const replaced = this.db.transaction(() => {
      this.db
        .prepare(
          `UPDATE device_certificates
           SET last_used_at = ?, first_used_at = coalesce(first_used_at, ?) WHERE id = ?`,
        )
        .run(now, now, certificateId);
      return row.first_used_at === null ? this.supersede(row.device_id, certificateId, now) : [];
    })();
    this.withdraw(replaced);
  }

  list(): DeviceCertificate[] {
    return this.db
      .prepare<[], CertificateRow>('SELECT * FROM device_certificates ORDER BY rowid DESC')
      .all()
      .map((r) => this.toCertificate(r));
  }

  listForDevice(deviceId: string): DeviceCertificate[] {
    return this.list().filter((c) => c.device_id === deviceId);
  }

  revoke(id: string): DeviceCertificate {
    if (this.row(id) === undefined) throw notFound('certificate');
    this.revokeWhere('id = ?', id);
    const row = this.row(id);
    if (row === undefined) throw notFound('certificate');
    return this.toCertificate(row);
  }

  revokeDevice(deviceId: string): void {
    this.revokeWhere('device_id = ?', deviceId);
  }

  revokeAll(): void {
    this.dropCodes();
    this.revokeWhere('1 = ?', 1);
  }

  private revokeWhere(condition: string, value: string | number): void {
    const ids = this.db
      .prepare<[string, string | number], { id: string }>(
        `UPDATE device_certificates SET revoked_at = ? WHERE revoked_at IS NULL AND ${condition}
         RETURNING id`,
      )
      .all(this.iso(), value)
      .map((r) => r.id);
    this.withdraw(ids);
  }

  /** Older certificates of a device, except `keepId`. Ones never used keep no claim either. */
  private supersede(deviceId: string, keepId: string, now: string): string[] {
    return this.db
      .prepare<[string, string, string], { id: string }>(
        `UPDATE device_certificates SET superseded_at = ?
         WHERE device_id = ? AND superseded_at IS NULL AND revoked_at IS NULL
           AND rowid < (SELECT rowid FROM device_certificates WHERE id = ?)
         RETURNING id`,
      )
      .all(now, deviceId, keepId)
      .map((r) => r.id);
  }

  private store(deviceId: string, publicKey: string, issued: IssuedCertificate): DeviceCertificate {
    const id = randomUUID();
    this.db
      .prepare(
        `INSERT INTO device_certificates
           (id, device_id, serial, fingerprint, public_key, created_at, expires_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        deviceId,
        issued.serial,
        issued.fingerprint,
        publicKey,
        this.iso(),
        issued.expiresAt.toISOString(),
      );
    const row = this.row(id);
    if (row === undefined) throw notFound('certificate');
    return this.toCertificate(row);
  }

  private row(id: string): CertificateRow | undefined {
    return this.db
      .prepare<[string], CertificateRow>('SELECT * FROM device_certificates WHERE id = ?')
      .get(id);
  }

  private toCertificate(row: CertificateRow): DeviceCertificate {
    const status =
      row.revoked_at !== null
        ? 'revoked'
        : row.superseded_at !== null
          ? 'superseded'
          : row.expires_at <= this.iso()
            ? 'expired'
            : row.first_used_at === null
              ? 'pending'
              : 'active';
    return DeviceCertificateSchema.parse({
      ...row,
      status,
      renew_after: new Date(Date.parse(row.created_at) + RENEW_AFTER_MS).toISOString(),
    });
  }

  private withdraw(ids: readonly string[]): void {
    if (ids.length === 0) return;
    for (const listener of this.listeners) listener(ids);
  }

  private pruneCodes(): void {
    const now = this.now();
    const live = this.codes.filter((c) => c.expiresAt > now);
    this.codes.splice(0, this.codes.length, ...live);
  }

  private iso(): string {
    return new Date(this.now()).toISOString();
  }
}

function badSignature(): ServiceError {
  return new ServiceError(400, 'validation_error', 'the key or its signature is not valid');
}
