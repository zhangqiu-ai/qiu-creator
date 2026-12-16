// Allowlist CONNECT proxy for the AI-lab service (QC-271).
// Tunnels HTTPS only to hostnames listed in the hosts file and refuses every
// other with 403, logging the hostname. It never decrypts and never logs
// headers or paths. Usage: node proxy.mjs <port> <hosts-file> <denied-log> [upstream-proxy-port]
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';

const [portArg, hostsFile, deniedLog, upstreamArg] = process.argv.slice(2);
const port = Number(portArg);
const upstream = upstreamArg === undefined ? null : Number(upstreamArg);

const allowed = () =>
  new Set(
    fs
      .readFileSync(hostsFile, 'utf8')
      .split('\n')
      .map((line) => line.trim().toLowerCase())
      .filter((line) => line !== '' && !line.startsWith('#')),
  );

const server = http.createServer((req, res) => {
  // Plain HTTP is never forwarded.
  fs.appendFileSync(deniedLog, `${new Date().toISOString()} deny http-request\n`);
  res.writeHead(403).end();
});

server.on('connect', (req, client, head) => {
  const target = req.url ?? '';
  const [host = '', portText = ''] = target.split(':');
  const hostname = host.toLowerCase();
  const targetPort = Number(portText);
  if (!allowed().has(hostname) || targetPort !== 443) {
    fs.appendFileSync(deniedLog, `${new Date().toISOString()} deny ${hostname}:${portText}\n`);
    client.end('HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\n\r\n');
    return;
  }
  const done = (remote) => {
    client.write('HTTP/1.1 200 Connection Established\r\n\r\n');
    if (head.length > 0) remote.write(head);
    remote.pipe(client);
    client.pipe(remote);
    remote.on('error', () => client.destroy());
    client.on('error', () => remote.destroy());
  };
  if (upstream === null) {
    const remote = net.connect(443, hostname, () => done(remote));
    remote.on('error', () => client.end('HTTP/1.1 502 Bad Gateway\r\n\r\n'));
  } else {
    // Through the system proxy: only this process may talk to it.
    const remote = net.connect(upstream, '127.0.0.1', () => {
      remote.write(`CONNECT ${hostname}:443 HTTP/1.1\r\nHost: ${hostname}:443\r\n\r\n`);
      remote.once('data', (chunk) => {
        if (
          chunk.toString().startsWith('HTTP/1.1 200') ||
          chunk.toString().startsWith('HTTP/1.0 200')
        )
          done(remote);
        else client.end('HTTP/1.1 502 Bad Gateway\r\n\r\n');
      });
    });
    remote.on('error', () => client.end('HTTP/1.1 502 Bad Gateway\r\n\r\n'));
  }
});

server.listen(port, '127.0.0.1');
