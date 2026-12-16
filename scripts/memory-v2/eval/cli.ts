import { existsSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { empty, run, type Run } from './run.ts';
import { score } from './score.ts';
import type { CreateAdapter } from './adapter.ts';

const [command = 'report', file, custom] = process.argv.slice(2);
function print(data: Run) {
  const report = score(data);
  console.log(JSON.stringify(report, null, 2));
  if (Object.values(report.statuses).includes('FAIL') || report.errors.length || report.load >= 15)
    process.exitCode = 1;
  else if (Object.values(report.statuses).includes('NOT_VERIFIED')) process.exitCode = 2;
}
if (command === 'report') {
  print(file ? (JSON.parse(readFileSync(file, 'utf8')) as Run) : empty());
} else if (command === 'run' && file) {
  const path = resolve(file);
  if (existsSync(path + '.partial')) throw new Error('存在未完成紀錄，請指定新檔');
  const limitMs = Number(process.env.QC_EVAL_LIMIT_MS ?? 600000);
  if (!Number.isSafeInteger(limitMs) || limitMs <= 0 || limitMs > 600000)
    throw new Error('時限須為 1 至 600000 毫秒');
  const data = empty();
  if (data.load >= 15) throw new Error('起始負載過高，暫停評測');
  if (existsSync(path)) throw new Error('請保留首輪結果，指定新的輸出路徑');
  const home = mkdtempSync(join(tmpdir(), 'qc274-'));
  const old = process.env.CREATORHUB_HOME;
  process.env.CREATORHUB_HOME = home;
  const checkpoint = () => {
    writeFileSync(path + '.partial', JSON.stringify(data) + '\n', { mode: 0o600, flag: 'wx' });
    renameSync(path + '.partial', path);
  };
  try {
    const url = custom ? pathToFileURL(resolve(custom)) : new URL('./local.ts', import.meta.url);
    if (!custom && (!process.env.CREATORHUB_MEMORY_PYTHON || !process.env.CREATORHUB_MEMORY_WORKER))
      throw new Error('請設定本機 Python 與 worker 絕對路徑');
    const { createAdapter } = (await import(url.href)) as { createAdapter: CreateAdapter };
    const adapter = await createAdapter({ home });
    writeFileSync(path, JSON.stringify(data), { flag: 'wx', mode: 0o600 });
    const remaining = limitMs - (Date.now() - Date.parse(data.start));
    if (remaining <= 0) throw new Error('初始化超時');
    await run(adapter, data, remaining, checkpoint);
    checkpoint();
    print(data);
  } finally {
    if (old === undefined) delete process.env.CREATORHUB_HOME;
    else process.env.CREATORHUB_HOME = old;
    rmSync(home, { recursive: true, force: true });
  }
} else throw new Error('用法：report [既有紀錄] 或 run 新紀錄 [本機 adapter 路徑]');
