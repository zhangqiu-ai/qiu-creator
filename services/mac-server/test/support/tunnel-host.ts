/**
 * A stand-in for the service that the test kills with SIGKILL:
 * `node --import tsx tunnel-host.ts <frpc> <run dir>`.
 */
import { RelayTunnelClient } from '../../src/relay/tunnel.js';

const [binary = '', runDir = ''] = process.argv.slice(2);
const client = new RelayTunnelClient(binary, runDir, {
  connected: () => {
    process.stdout.write('connected\n');
  },
});
client.start({
  server: { server_ip: '127.0.0.1', server_port: 1 },
  secrets: { token: 't', ca_cert: 'a', client_cert: 'b', client_key: 'c' },
  localPort: 2,
  remotePort: 3,
});
setInterval(() => undefined, 1_000);
