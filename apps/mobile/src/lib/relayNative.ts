/** The Swift side of the relay (modules/relay-gateway). Null where it isn't built in. */
export interface RelayNative {
  ensure: () => Promise<string | null>;
  stop: () => Promise<void>;
  lastFailure: () => Promise<RelayFailure | null>;
  credential: () => Promise<RelayCredential | null>;
  createKey: () => Promise<{ keyId: string; publicKey: string }>;
  sign: (keyId: string, message: string) => Promise<string>;
  install: (input: RelayCredentialInput) => Promise<void>;
  remove: () => Promise<void>;
  randomBytes: (count: number) => Promise<string>;
  sha256: (base64: string) => Promise<string>;
  sha256Text: (text: string) => Promise<string>;
  hmac: (key: string, message: string) => Promise<string>;
}

/**
 * Why the gateway could not use the Mac. The same word is in the `X-Relay-Failure` header of the
 * 502 it answers with. `closed_before_response` is also what a revoked certificate looks like.
 */
export type RelayFailure =
  | 'unreachable'
  | 'timed_out'
  | 'untrusted_server'
  | 'certificate_rejected'
  | 'closed_before_response';

export interface RelayCredential {
  keyId: string;
  certificateId: string;
  renewAfter: string;
  host: string;
  port: string;
  caDer: string;
}

export interface RelayCredentialInput {
  keyId: string;
  certificateId: string;
  renewAfter: string;
  host: string;
  port: number;
  certificateDer: string;
  caDer: string;
}
