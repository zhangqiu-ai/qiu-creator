/** The Swift side of the relay (modules/relay-gateway). Null where it isn't built in. */
export interface RelayNative {
  ensure: () => Promise<string | null>;
  stop: () => Promise<void>;
  lastFailure: () => Promise<RelayFailure | null>;
  network: () => Promise<RelayNetwork>;
  /** Times five new connections, so `network` has nothing older than this. */
  measure: () => Promise<void>;
  addListener: (event: 'onNetworkChange', listener: () => void) => { remove: () => void };
  credential: () => Promise<RelayCredential | null>;
  createKey: () => Promise<{ keyId: string; publicKey: string }>;
  sign: (keyId: string, message: string) => Promise<string>;
  /** Stores an enrollment after checking the certificate is for this key and from this CA. */
  install: (input: RelayCredentialInput) => Promise<void>;
  /** The same for a renewal, against the pinned CA; the replaced one stays until this one works. */
  installRenewal: (input: RelayRenewalInput) => Promise<void>;
  /** Deletes keys and certificates that no stored credential uses. */
  discardUnused: () => Promise<void>;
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

export interface RelayNetwork {
  /** IPv4 addresses of VPN interfaces that are up; `vpn` for one that isn't a `utun`. */
  vpnAddresses: string[];
  /** A name for the current network that says nothing about it. */
  networkId: string | null;
  /** Milliseconds it took to reach the Mac, oldest first, at most 5. */
  handshakes: number[];
  /** Where the last connection to the relay went. */
  relayAddress: string | null;
}

export interface RelayCredential {
  keyId: string;
  certificateId: string;
  renewAfter: string;
  host: string;
  port: string;
  caDer: string;
}

export interface RelayRenewalInput {
  keyId: string;
  certificateId: string;
  renewAfter: string;
  certificateDer: string;
}

export interface RelayCredentialInput extends RelayRenewalInput {
  host: string;
  port: number;
  caDer: string;
}
