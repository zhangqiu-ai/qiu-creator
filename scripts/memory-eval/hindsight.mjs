import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { request } from 'node:http';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

// No base URL, caller-supplied bank/tag, proxies, credentials or redirect following.
export function loopback() {
  const bank = randomUUID();
  return (port) => {
    assert.ok(Number.isInteger(port) && port > 0 && port <= 65535);
    const base = '/v1/default/banks/qc257-' + bank;
    return (method, path, data) =>
      new Promise((resolve, reject) => {
        const req = request(
          {
            host: '127.0.0.1',
            port,
            agent: false,
            path: base + path,
            method,
            headers: { 'content-type': 'application/json' },
            signal: AbortSignal.timeout(10000),
          },
          (res) => {
            let body = '';
            res.setEncoding('utf8');
            res.on('data', (chunk) => {
              body += chunk;
              if (body.length > 1048576) req.destroy(new Error('oversize response'));
            });
            res.on('error', reject);
            res.on('end', () => {
              try {
                if (res.statusCode === 404 && method === 'GET') return resolve(null);
                assert.equal(res.statusCode, 200, method + ' ' + path + ' HTTP ' + res.statusCode);
                resolve(JSON.parse(body));
              } catch (error) {
                reject(error);
              }
            });
          },
        );
        req.on('error', reject);
        req.end(data ? JSON.stringify(data) : undefined);
      });
  };
}

function tag(e, scope = e.scope) {
  return (e.document ? 'document-' : 'memory-') + scope;
}

export async function hindsight(python) {
  const child = spawn(python, ['-I', fileURLToPath(new URL('./local.py', import.meta.url))], {
    env: { PATH: '/usr/bin:/bin' },
    stdio: ['pipe', 'pipe', 'inherit'],
  });
  const exit = once(child, 'close').catch(() => [null]);
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  async function next() {
    const line = await lines.next();
    assert.ok(!line.done, 'Hindsight subprocess exited');
    return JSON.parse(line.value);
  }
  const resources = [];
  let api;
  const bind = loopback(),
    withdrawn = [];
  async function start() {
    const ready = await next();
    assert.ok(Number.isInteger(ready.port), 'No ready port');
    resources.push({ ...ready, retains: 0, usage_reports: 0, retain_tokens: 0 });
    api = bind(ready.port);
  }
  const doc = (id) => '/documents/' + encodeURIComponent(id);
  async function remove(e) {
    const deleted = await api('DELETE', doc(e.id));
    assert.ok(
      deleted.success && deleted.document_id === e.id && deleted.memory_units_deleted === 1,
    );
    assert.equal(await api('GET', doc(e.id)), null);
    withdrawn.push(e.id);
  }
  async function put(e, previous) {
    if (previous) await remove(previous);
    const result = await api('POST', '/memories', {
      async: false,
      items: [{ document_id: e.id, timestamp: e.at, content: e.text, tags: [tag(e)] }],
    });
    assert.ok(result.success && result.items_count === 1 && result.async === false);
    const stats = resources.at(-1);
    stats.retains++;
    if (result.usage) {
      stats.usage_reports++;
      stats.retain_tokens += result.usage.total_tokens;
      assert.equal(result.usage.total_tokens, 0);
    }
  }
  try {
    await start();
  } catch (error) {
    child.stdin.end();
    throw error;
  }
  return {
    resources,
    put,
    remove,
    async retry(e) {
      await put(e);
      const d = await api('GET', doc(e.id));
      assert.equal(d.memory_unit_count, 1);
      assert.equal(d.original_text, e.text);
    },
    async recall(e) {
      const tags = e.shared ? [tag(e), tag(e, 'work')] : [tag(e)];
      const response = await api('POST', '/memories/recall', {
        query: e.text,
        tags,
        tags_match: 'any_strict',
        budget: 'low',
        max_tokens: 1000,
        query_timestamp: e.at,
      });
      return response.results.map((r) => {
        assert.ok(r.tags?.length === 1 && tags.includes(r.tags[0]), 'Scope tag mismatch');
        return { id: r.document_id, text: r.text };
      });
    },
    async restart() {
      child.stdin.write('restart\n');
      Object.assign(resources.at(-1), await next());
      await start();
      for (const id of withdrawn) assert.equal(await api('GET', doc(id)), null);
    },
    async close() {
      child.stdin.end();
      Object.assign(resources.at(-1), await next());
      assert.equal((await exit)[0], 0);
    },
  };
}
