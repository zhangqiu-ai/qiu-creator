import net from 'node:net';

const SIGNATURE = Buffer.from([
  0x0d, 0x0a, 0x0d, 0x0a, 0x00, 0x0d, 0x0a, 0x51, 0x55, 0x49, 0x54, 0x0a,
]);
const FIXED_BYTES = 16;
/** Addresses plus TLVs; frpc sends 12 or 36 bytes. */
const MAX_BODY_BYTES = 1024;

export type ProxyHeader =
  | { kind: 'incomplete' }
  | { kind: 'invalid' }
  /** `length`: bytes to drop before the TLS stream. */
  | { kind: 'ok'; address: string; length: number };

/**
 * PROXY protocol v2 (https://www.haproxy.org/download/3.0/doc/proxy-protocol.txt),
 * TCP over IPv4 or IPv6 only. Anything else, `LOCAL` included, is refused: the
 * listener never falls back to the address of the connection, which is always
 * the tunnel client on this Mac.
 */
export function parseProxyHeader(data: Buffer): ProxyHeader {
  const known = Math.min(data.length, SIGNATURE.length);
  if (!data.subarray(0, known).equals(SIGNATURE.subarray(0, known))) return { kind: 'invalid' };
  if (data.length < FIXED_BYTES) return { kind: 'incomplete' };
  const bodyLength = data.readUInt16BE(14);
  const ipv6 = data[13] === 0x21;
  if (data[12] !== 0x21 || (!ipv6 && data[13] !== 0x11)) return { kind: 'invalid' };
  if (bodyLength < (ipv6 ? 36 : 12) || bodyLength > MAX_BODY_BYTES) return { kind: 'invalid' };
  const length = FIXED_BYTES + bodyLength;
  if (data.length < length) return { kind: 'incomplete' };
  if (!ipv6) return { kind: 'ok', address: data.subarray(16, 20).join('.'), length };
  const groups = Array.from({ length: 8 }, (_, i) => data.readUInt16BE(16 + i * 2).toString(16));
  return { kind: 'ok', address: groups.join(':'), length };
}

/** What rate limits count: an IPv4 address, or the /64 network of an IPv6 one. */
export function addressKey(address: string): string {
  return net.isIPv6(address) ? address.split(':').slice(0, 4).join(':') : address;
}
